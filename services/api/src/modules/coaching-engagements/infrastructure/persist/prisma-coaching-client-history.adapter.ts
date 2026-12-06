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
import { coachingSessionStorage } from "../../application/coaching-session-private-storage";

const pageSize = 20;
const appointmentSelection = {
  id: true,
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

type BookingRefs = {
  hold: Awaited<ReturnType<CoachingBookingHolds["get"]>>;
  signatureDeadline: string | null;
  prepRequired?: boolean;
};

function mapAppointment(
  appointment: Appointment,
  refs: BookingRefs,
  privateNote: string | null
): CoachingClientAppointment {
  const { engagement } = appointment;
  let status: CoachingClientAppointment["status"] = "confirmed";
  if (
    appointment.status === "cancelled" ||
    refs.hold?.status === "CANCELLED" ||
    refs.hold?.status === "EXPIRED"
  ) {
    status = "released";
  } else if (appointment.status === "completed") {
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
    startAt: appointment.startAt.toISOString(),
    endAt: appointment.endAt.toISOString(),
    status,
    paymentStatus: engagement.paymentStatus,
    bookingId: refs.hold?.confirmedBookingId ?? null,
    signatureDeadline: refs.signatureDeadline,
    invoiceId: engagement.invoiceId,
    ...(appointment.prepDocumentId && { hasPreparationResponse: true }),
    signRequestId: jsonText(engagement.timeline[0]?.metadataJson, "requestId"),
    privateNote,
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

    const appointments = this.prisma.coachingSession.findMany({
      where,
      orderBy: [{ startAt: "desc" }, { id: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize + 1,
      select: appointmentSelection,
    });

    const refs = new Map<string, Promise<BookingRefs>>();
    const withRefs = async (appointment: Appointment) => {
      const engagementId = appointment.engagement.id;
      let lookup = refs.get(engagementId);
      if (!lookup) {
        lookup = this.getBookingRefs(tenantId, workspaceId, engagementId);
        refs.set(engagementId, lookup);
      }
      const [bookingRefs, note] = await Promise.all([
        lookup,
        appointment.status === "completed"
          ? this.privateStorage.get(
              coachingSessionStorage(tenantId, workspaceId, appointment.id, "notes")
            )
          : null,
      ]);
      return mapAppointment(
        appointment,
        bookingRefs,
        typeof note?.value === "string" ? note.value : null
      );
    };
    const nextAppointment = async () => {
      let after: { startAt: Date; id: string } | undefined;
      while (true) {
        const next = await this.prisma.coachingSession.findFirst({
          where: {
            ...where,
            startAt: { gte: now },
            status: "scheduled",
            ...(after && {
              OR: [
                { startAt: { gt: after.startAt } },
                { startAt: after.startAt, id: { gt: after.id } },
              ],
            }),
          },
          orderBy: [{ startAt: "asc" }, { id: "asc" }],
          select: appointmentSelection,
        });
        if (!next) {
          return null;
        }
        const appointment = await withRefs(next);
        if (appointment.status !== "released") {
          return appointment;
        }
        after = { startAt: next.startAt, id: next.id };
      }
    };
    const [upcoming, pageRows] = await Promise.all([nextAppointment(), appointments]);
    return {
      nextAppointment: upcoming,
      appointments: await Promise.all(pageRows.slice(0, pageSize).map(withRefs)),
      hasNextPage: pageRows.length > pageSize,
    };
  }

  private async getBookingRefs(
    tenantId: string,
    workspaceId: string,
    engagementId: string
  ): Promise<BookingRefs> {
    const checkout = await this.checkouts.getByEngagement({ tenantId, workspaceId, engagementId });
    if (!checkout) {
      return { hold: null, signatureDeadline: null };
    }
    const hold = await this.bookingHolds.get({
      tenantId,
      workspaceId,
      holdId: checkout.bookingHoldId,
    });
    return {
      hold,
      signatureDeadline: checkout.signatureDeadline,
      prepRequired: Boolean(checkout.prep),
    };
  }
}
