import { Inject, Injectable } from "@nestjs/common";
import { EXT_KV_PORT, PrismaService, type ExtKvPort } from "@corely/data";
import type { CoachingClientAppointment, CoachingClientHistory } from "@corely/contracts";
import type { Prisma } from "@prisma/client";
import { CoachingBookingHolds } from "../../../booking/public";
import { CoachingBookingCheckoutStore } from "./coaching-booking-checkout.store";
import type {
  CoachingClientHistoryRepository,
  CoachingClientHistoryScope,
} from "../../application/use-cases/get-coaching-client-history.usecase";
import {
  coachingSessionHoldId,
  coachingSessionTimes,
} from "../../application/coaching-session-times";
import { coachingSessionStorage } from "../../application/coaching-session-private-storage";

const pageSize = 20;
const appointmentSelection = {
  id: true,
  sequenceNo: true,
  bookingHoldId: true,
  startAt: true,
  endAt: true,
  status: true,
  prepDocumentId: true,
  debriefSubmittedAt: true,
  engagement: {
    select: {
      id: true,
      locale: true,
      status: true,
      paymentStatus: true,
      invoiceId: true,
      payments: {
        where: { status: { in: ["captured", "refunded"] } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: {
          tenantId: true,
          workspaceId: true,
          sessionId: true,
          amountCents: true,
          refundedAmountCents: true,
        },
      },
      offer: { select: { titleJson: true, localeDefault: true, debriefTemplateJson: true } },
      timeline: {
        where: { eventType: "coaching.agreement.prepared" },
        orderBy: { occurredAt: "desc" },
        take: 1,
        select: { metadataJson: true },
      },
    },
  },
} satisfies Prisma.CoachingSessionSelect;

type Appointment = Prisma.CoachingSessionGetPayload<{ select: typeof appointmentSelection }>;

const jsonText = (value: Prisma.JsonValue | undefined, field: string) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const entry = value[field];
  return typeof entry === "string" && entry.trim() ? entry : null;
};

type HoldAppointment = Awaited<ReturnType<CoachingBookingHolds["listAppointments"]>>[number];
type BookingRefs = {
  hold: HoldAppointment | undefined;
  signatureDeadline: string | null;
  prepRequired: boolean;
  hasCheckout: boolean;
  sessionCount?: number;
};

function mapAppointment(
  appointment: Appointment,
  refs: BookingRefs,
  scope: CoachingClientHistoryScope,
  now: Date
): CoachingClientAppointment {
  const { engagement } = appointment;
  const { hold } = refs;
  const booking = hold?.booking;
  const times =
    appointment.status !== "completed" && booking && hold
      ? coachingSessionTimes(appointment, hold, booking)
      : appointment;
  const matchingPayments = engagement.payments.filter(
    (payment) => payment.tenantId === scope.tenantId && payment.workspaceId === scope.workspaceId
  );
  const payment =
    matchingPayments.find(({ sessionId }) => sessionId === appointment.id) ??
    matchingPayments.find(({ sessionId }) => sessionId === null) ??
    // One payment covers the whole programme and is linked to its first session.
    (refs.sessionCount ? matchingPayments[0] : undefined);
  const refunded = Boolean(
    payment && payment.amountCents > 0 && payment.refundedAmountCents >= payment.amountCents
  );
  let status: CoachingClientAppointment["status"] = "confirmed";
  if (appointment.status === "completed") {
    status = "completed";
  } else if (
    appointment.status === "cancelled" ||
    (refs.hasCheckout && !hold) ||
    hold?.status === "CANCELLED" ||
    hold?.status === "EXPIRED" ||
    (hold?.status === "ACTIVE" && hold.expiresAt <= now) ||
    (hold?.status === "CONFIRMED" &&
      (!booking || !["CONFIRMED", "COMPLETED"].includes(booking.status)))
  ) {
    status = "released";
  } else if (booking?.status === "COMPLETED") {
    status = "completed";
  } else if (refs.hold?.status === "CONFIRMED") {
    status = refs.prepRequired
      ? appointment.prepDocumentId
        ? "ready_for_session"
        : "preparation_due"
      : "confirmed";
  } else if (engagement.status === "pending_signature") {
    status = "awaiting_signature";
  } else if (engagement.status === "pending_payment" || engagement.status === "draft") {
    status = "awaiting_payment";
  }

  return {
    sessionId: appointment.id,
    engagementId: engagement.id,
    title:
      jsonText(engagement.offer.titleJson, engagement.locale) ??
      jsonText(engagement.offer.titleJson, engagement.offer.localeDefault) ??
      "Coaching",
    ...(refs.sessionCount && {
      programme: { sequenceNo: appointment.sequenceNo, sessionCount: refs.sessionCount },
    }),
    startAt: times.startAt.toISOString(),
    endAt: times.endAt.toISOString(),
    status,
    paymentStatus: refunded ? "refunded" : engagement.paymentStatus,
    bookingId: booking?.id ?? null,
    signatureDeadline: refs.signatureDeadline,
    invoiceId: engagement.invoiceId,
    ...(appointment.prepDocumentId && { hasPreparationResponse: true }),
    signRequestId: jsonText(engagement.timeline[0]?.metadataJson, "requestId"),
    privateNote: null,
    debriefStatus: appointment.debriefSubmittedAt
      ? "submitted"
      : appointment.status === "completed" && engagement.offer.debriefTemplateJson
        ? "pending"
        : null,
  };
}

@Injectable()
export class PrismaCoachingClientHistoryAdapter implements CoachingClientHistoryRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly checkouts: CoachingBookingCheckoutStore,
    private readonly bookingHolds: CoachingBookingHolds,
    @Inject(EXT_KV_PORT) private readonly privateStorage: ExtKvPort
  ) {}

  async getHistory(
    scope: CoachingClientHistoryScope,
    now: Date,
    page: number
  ): Promise<CoachingClientHistory> {
    const { tenantId, workspaceId, coachUserId, clientPartyId } = scope;
    const where = {
      tenantId,
      workspaceId,
      engagement: { tenantId, workspaceId, coachUserId, clientPartyId, archivedAt: null },
    } satisfies Prisma.CoachingSessionWhereInput;

    const rows = await this.prisma.coachingSession.findMany({
      where,
      select: appointmentSelection,
    });
    const checkouts = await this.checkouts.getByEngagements({ tenantId, workspaceId }, [
      ...new Set(rows.map(({ engagement }) => engagement.id)),
    ]);
    const holds = await this.bookingHolds.listAppointments({
      tenantId,
      workspaceId,
      clientPartyId,
      holdIds: [
        ...new Set(
          rows.flatMap((row) => {
            const checkout = checkouts.get(row.engagement.id);
            return checkout ? [coachingSessionHoldId(row, checkout)] : [];
          })
        ),
      ],
    });
    const byId = new Map(holds.map((hold) => [hold.id, hold]));
    const appointments = rows.map((row) => {
      const checkout = checkouts.get(row.engagement.id);
      return mapAppointment(
        row,
        {
          hold: checkout ? byId.get(coachingSessionHoldId(row, checkout)) : undefined,
          signatureDeadline: checkout?.signatureDeadline ?? null,
          prepRequired: Boolean(checkout?.prep),
          hasCheckout: Boolean(checkout),
          sessionCount: checkout?.programme?.sessionCount,
        },
        scope,
        now
      );
    });
    // Canonical Booking times can move a session across the date or page boundary.
    appointments.sort(
      (left, right) =>
        left.startAt.localeCompare(right.startAt) || left.sessionId.localeCompare(right.sessionId)
    );
    const upcomingCutoff = now.toISOString();
    const nextAppointment =
      appointments.find(
        (appointment) =>
          appointment.startAt >= upcomingCutoff &&
          !["completed", "released"].includes(appointment.status)
      ) ?? null;
    const from = (page - 1) * pageSize;
    const pageRows = appointments.reverse().slice(from, from + pageSize);
    const completed = new Set(
      rows.filter(({ status }) => status === "completed").map(({ id }) => id)
    );
    const items = await Promise.all(
      pageRows.map(async (appointment) => {
        if (!completed.has(appointment.sessionId)) {
          return appointment;
        }
        const note = await this.privateStorage.get(
          coachingSessionStorage(tenantId, workspaceId, appointment.sessionId, "notes")
        );
        return { ...appointment, privateNote: typeof note?.value === "string" ? note.value : null };
      })
    );
    return {
      nextAppointment,
      appointments: items,
      hasNextPage: appointments.length > from + pageSize,
    };
  }
}
