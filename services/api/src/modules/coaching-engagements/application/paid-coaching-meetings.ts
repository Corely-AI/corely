import { Inject, Injectable } from "@nestjs/common";
import type { GuestMeeting } from "@corely/contracts";
import { CLOCK_PORT_TOKEN, type ClockPort } from "@corely/kernel";
import { BookingMeetings, CoachingBookingHolds } from "../../booking/public";
import type { CoachingEngagementRecord, CoachingSessionRecord } from "../domain/coaching.types";
import {
  CoachingBookingCheckoutStore,
  type CoachingBookingCheckout,
} from "../infrastructure/persist/coaching-booking-checkout.store";
import { PrismaCoachingEngagementRepositoryAdapter } from "../infrastructure/persist/prisma-coaching-engagement-repository.adapter";
import { toCoachingSessionDto } from "./mappers/coaching-dto.mapper";

type Scope = { tenantId: string; workspaceId: string };
type HoldAppointment = Awaited<ReturnType<CoachingBookingHolds["listAppointments"]>>[number];
type Appointment = NonNullable<HoldAppointment["booking"]>;
type MeetingStatus = {
  meeting: GuestMeeting;
  version?: string;
  appointment?: { status: Appointment["status"]; startAt: string; endAt: string };
};

export function coachingBookingReceiptUrl(
  base: string,
  slug: string,
  serviceId: string,
  engagementId: string
) {
  const url = new URL(
    `/w/${encodeURIComponent(slug)}/coaching/${encodeURIComponent(serviceId)}`,
    base
  );
  url.searchParams.set("receipt", engagementId);
  return url.toString();
}

@Injectable()
export class PaidCoachingMeetings {
  constructor(
    private readonly checkouts: CoachingBookingCheckoutStore,
    private readonly repository: PrismaCoachingEngagementRepositoryAdapter,
    private readonly holds: CoachingBookingHolds,
    private readonly meetings: BookingMeetings,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async sessionSummaries(scope: Scope, sessions: CoachingSessionRecord[]) {
    // Checkout reserves the first session; subsequent sessions may have their own legacy details.
    const checkoutSessions = sessions.filter(({ sequenceNo }) => sequenceNo === 1);
    const checkouts = await this.checkouts.getByEngagements(scope, [
      ...new Set(checkoutSessions.map(({ engagementId }) => engagementId)),
    ]);
    const holds = await this.holds.listAppointments({
      ...scope,
      holdIds: [...new Set([...checkouts.values()].map(({ bookingHoldId }) => bookingHoldId))],
    });
    const bookingIds = new Map(holds.map(({ id, booking }) => [id, booking?.id]));

    return Promise.all(
      sessions.map(async (session) => {
        const checkout = session.sequenceNo === 1 ? checkouts.get(session.engagementId) : undefined;
        const bookingId = checkout && bookingIds.get(checkout.bookingHoldId);
        const summary = toCoachingSessionDto(session);
        if (bookingId && summary.meetingLink) {
          const allowsLegacyLink = await this.meetings.allowsLegacyLinkForStaff({
            ...scope,
            bookingId,
          });
          if (!allowsLegacyLink) {
            summary.meetingLink = null;
          }
        }
        return { ...summary, bookingId };
      })
    );
  }

  async forReceipt(
    scope: Scope,
    checkout: CoachingBookingCheckout,
    engagement: CoachingEngagementRecord
  ) {
    const { meeting, appointment } = await this.resolve(scope, checkout, engagement);
    return { meeting, appointment };
  }

  async readyNotice(scope: Scope, bookingId: string) {
    const associatedCheckout = await this.checkoutForBooking(scope, bookingId);
    if (!associatedCheckout) {
      return null;
    }
    const { checkout, engagementId } = associatedCheckout;
    const [engagement, payment] = await Promise.all([
      this.repository.findEngagementById(scope.tenantId, scope.workspaceId, engagementId),
      this.repository.findLatestPaymentByEngagement(scope.tenantId, engagementId),
    ]);
    if (!engagement) {
      return null;
    }
    if (
      payment?.workspaceId === scope.workspaceId &&
      payment.status === "refunded" &&
      payment.refundedAmountCents === payment.amountCents
    ) {
      return null;
    }
    const result = await this.resolve(scope, checkout, engagement, bookingId);
    if (result.meeting.status !== "ready" || !result.version) {
      return null;
    }
    return {
      clientEmail: checkout.clientEmail,
      serviceId: checkout.serviceOfferingId,
      engagementId,
      version: result.version,
    };
  }

  private async checkoutForBooking(scope: Scope, bookingId: string) {
    const binding = await this.checkouts.preparationForBooking(scope, bookingId);
    if (binding) {
      const checkout = await this.checkouts.getByEngagement({
        ...scope,
        engagementId: binding.engagementId,
      });
      return checkout ? { engagementId: binding.engagementId, checkout } : null;
    }

    // Older confirmed checkouts without preparation have no reverse booking binding.
    const hold = await this.holds.getConfirmedHoldForBooking({ ...scope, bookingId });
    return hold?.bookedByPartyId
      ? this.checkouts.getByHold({ ...scope, holdId: hold.id, clientPartyId: hold.bookedByPartyId })
      : null;
  }

  private async resolve(
    scope: Scope,
    checkout: CoachingBookingCheckout,
    engagement: CoachingEngagementRecord,
    expectedBookingId?: string
  ): Promise<MeetingStatus> {
    if (
      engagement.archivedAt ||
      engagement.paymentStatus !== "captured" ||
      engagement.contractStatus !== "signed"
    ) {
      return { meeting: { status: "unavailable" } };
    }
    const [hold] = await this.holds.listAppointments({
      ...scope,
      holdIds: [checkout.bookingHoldId],
      clientPartyId: checkout.clientPartyId,
    });
    const booking = hold?.status === "CONFIRMED" ? hold.booking : null;
    if (!booking || (expectedBookingId && expectedBookingId !== booking.id)) {
      return { meeting: { status: "unavailable" } };
    }
    const appointment = {
      status: booking.status,
      startAt: booking.startAt.toISOString(),
      endAt: booking.endAt.toISOString(),
    };
    if (booking.status !== "CONFIRMED" || booking.endAt <= this.clock.now()) {
      return { appointment, meeting: { status: "unavailable" } };
    }
    if (checkout.prep) {
      const binding = await this.checkouts.preparationForBooking(scope, booking.id);
      const session =
        binding?.engagementId === engagement.id
          ? await this.repository.findSessionById(
              scope.tenantId,
              scope.workspaceId,
              binding.sessionId
            )
          : null;
      if (!session || session.engagementId !== engagement.id || !session.prepSubmittedAt) {
        return { appointment, meeting: { status: "waiting_for_preparation" } };
      }
    }
    const { link, allowsServiceLink } = await this.meetings.linkForGuest({
      ...scope,
      bookingId: booking.id,
    });
    if (link) {
      return {
        appointment,
        meeting: { status: "ready", provider: link.provider, joinUrl: link.joinUrl },
        version: link.version,
      };
    }
    if (allowsServiceLink && checkout.prep?.meetingUrl) {
      return {
        appointment,
        meeting: { status: "ready", provider: "manual", joinUrl: checkout.prep.meetingUrl },
      };
    }
    return { appointment, meeting: { status: "waiting_for_link" } };
  }
}
