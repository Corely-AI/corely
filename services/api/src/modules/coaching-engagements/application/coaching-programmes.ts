import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type {
  CoachingProgrammeDto,
  ScheduleCoachingProgrammeSessionInput,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  ID_GENERATOR_TOKEN,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type ClockPort,
  type IdGeneratorPort,
  type OutboxPort,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import {
  BookingMeetings,
  CoachingBookingHolds,
  CreateBookingUseCase,
  LegacyPublicBookingAvailabilityUseCase,
} from "../../booking/public";
import { programmeSessionStart } from "../domain/coaching-programme";
import { canManageEngagement, isFullyRefunded } from "../domain/coaching-state.machine";
import type {
  CoachingEngagementRecord,
  CoachingPaymentRecord,
  CoachingSessionRecord,
} from "../domain/coaching.types";
import {
  CoachingBookingCheckoutStore,
  type CoachingBookingCheckout,
} from "../infrastructure/persist/coaching-booking-checkout.store";
import { PrismaCoachingEngagementRepositoryAdapter } from "../infrastructure/persist/prisma-coaching-engagement-repository.adapter";
import {
  coachingPrepDueAt,
  coachingSessionHoldId,
  programmeAppointments,
} from "./coaching-session-times";
import { enqueuePaidCoachingPrep } from "./paid-coaching-deadline";

const SESSION_SCHEDULED = "coaching.programme.session_scheduled";
const holdMs = 10 * 60_000;

type Scope = { tenantId: string; workspaceId: string; engagementId: string };
type Programme = NonNullable<CoachingBookingCheckout["programme"]>;
type Reservation = { sequenceNo: number; startAt: Date; actorUserId: string | null };

/** Sessions can be booked while the programme is signed, paid and not refunded in full. */
function isActiveProgramme(
  checkout: CoachingBookingCheckout,
  engagement: CoachingEngagementRecord | null,
  payment: CoachingPaymentRecord | null
) {
  return (
    engagement?.paymentStatus === "captured" &&
    engagement.contractStatus === "signed" &&
    !engagement.archivedAt &&
    engagement.clientPartyId === checkout.clientPartyId &&
    (payment?.status === "captured" || payment?.status === "refunded") &&
    !isFullyRefunded(payment)
  );
}

@Injectable()
export class CoachingProgrammes {
  constructor(
    private readonly repo: PrismaCoachingEngagementRepositoryAdapter,
    private readonly checkouts: CoachingBookingCheckoutStore,
    private readonly holds: CoachingBookingHolds,
    private readonly bookings: CreateBookingUseCase,
    private readonly meetings: BookingMeetings,
    private readonly availability: LegacyPublicBookingAvailabilityUseCase,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(ID_GENERATOR_TOKEN) private readonly ids: IdGeneratorPort
  ) {}

  /**
   * Books the follow-up sessions of a confirmed programme. Each session commits on its own, so a
   * retry continues where the last attempt stopped and one clash never blocks the others.
   */
  async scheduleAll(scope: Scope): Promise<void> {
    const programme = (await this.checkouts.getByEngagement(scope))?.programme;
    if (!programme) {
      return;
    }
    const existing = new Set(
      (await this.repo.listEngagementSessions(scope)).map(({ sequenceNo }) => sequenceNo)
    );
    for (let sequenceNo = 2; sequenceNo <= programme.sessionCount; sequenceNo++) {
      if (existing.has(sequenceNo)) {
        continue;
      }
      const startAt = programmeSessionStart(
        new Date(programme.firstStartAt),
        sequenceNo,
        programme
      );
      try {
        await this.uow.withinTransaction(async (tx) => {
          const current = await this.lockActiveProgramme(scope, tx);
          if (current && !current.sessions.some((session) => session.sequenceNo === sequenceNo)) {
            await this.reserve(
              scope,
              current.checkout,
              { sequenceNo, startAt, actorUserId: null },
              null,
              tx
            );
          }
        });
      } catch (error) {
        // The slot is taken or the coach is away. The session stays on the coach's list.
        if (!(error instanceof ConflictException || error instanceof BadRequestException)) {
          throw error;
        }
      }
    }
  }

  /** Lets the coach choose the time of a session that has no active appointment. */
  async scheduleOne(input: ScheduleCoachingProgrammeSessionInput, ctx: UseCaseContext) {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException();
    }
    const scope = { tenantId, workspaceId, engagementId: input.engagementId };
    return this.uow.withinTransaction(async (tx) => {
      const engagement = await this.repo.findEngagementById(
        tenantId,
        workspaceId,
        input.engagementId,
        tx
      );
      if (!engagement || !canManageEngagement(engagement, ctx)) {
        throw new NotFoundException("Programme not found.");
      }
      const current = await this.lockActiveProgramme(scope, tx);
      if (!current || input.sequenceNo > current.checkout.programme.sessionCount) {
        throw new ConflictException("This programme has no session to schedule.");
      }
      const session =
        current.sessions.find(({ sequenceNo }) => sequenceNo === input.sequenceNo) ?? null;
      if (session) {
        const active = await this.activeSessionIds(scope, current.checkout, [session], tx);
        if (active.has(session.id)) {
          throw new ConflictException("This session already has an appointment.");
        }
      }
      return this.reserve(
        scope,
        current.checkout,
        { sequenceNo: input.sequenceNo, startAt: new Date(input.startAt), actorUserId: userId },
        session,
        tx
      );
    });
  }

  /** Arranged sessions of an active programme, at the times of their current appointments. */
  async schedule(scope: Scope) {
    const checkout = await this.checkouts.getByEngagement(scope);
    if (!checkout?.programme || !isActiveProgramme(checkout, ...(await this.standing(scope)))) {
      return null;
    }
    const sessions = await this.repo.listEngagementSessions(scope);
    const appointments = await this.holds.listAppointments({
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      holdIds: sessions.map((session) => coachingSessionHoldId(session, checkout)),
      clientPartyId: checkout.clientPartyId,
    });
    return {
      ...checkout.programme,
      sessions: programmeAppointments(sessions, checkout, appointments),
    };
  }

  async describe(scope: Scope): Promise<CoachingProgrammeDto | null> {
    const checkout = await this.checkouts.getByEngagement(scope);
    const programme = checkout?.programme;
    if (!checkout || !programme) {
      return null;
    }
    const [sessions, standing] = await Promise.all([
      this.repo.listEngagementSessions(scope),
      this.standing(scope),
    ]);
    const active = await this.activeSessionIds(scope, checkout, sessions);
    const arranged = new Set(
      sessions.filter(({ id }) => active.has(id)).map(({ sequenceNo }) => sequenceNo)
    );
    const { sessionCount, intervalWeeks, timezone, firstStartAt } = programme;
    return {
      sessionCount,
      intervalWeeks,
      timezone,
      completedCount: sessions.filter(({ status }) => status === "completed").length,
      toSchedule: isActiveProgramme(checkout, ...standing)
        ? Array.from({ length: sessionCount }, (_, index) => index + 1)
            .filter((sequenceNo) => !arranged.has(sequenceNo))
            .map((sequenceNo) => ({
              sequenceNo,
              suggestedStartAt: programmeSessionStart(
                new Date(firstStartAt),
                sequenceNo,
                programme
              ).toISOString(),
            }))
        : [],
    };
  }

  private async standing({ tenantId, workspaceId, engagementId }: Scope, tx?: TransactionContext) {
    return [
      await this.repo.findEngagementById(tenantId, workspaceId, engagementId, tx),
      await this.repo.findLatestPaymentByEngagement(tenantId, engagementId, tx),
    ] as const;
  }

  private async lockActiveProgramme(scope: Scope, tx: TransactionContext) {
    await this.repo.lockInvoiceIssuance(scope, tx);
    const checkout = await this.checkouts.getByEngagement(scope, tx);
    if (!checkout?.programme || !isActiveProgramme(checkout, ...(await this.standing(scope, tx)))) {
      return null;
    }
    return {
      checkout: { ...checkout, programme: checkout.programme },
      sessions: await this.repo.listEngagementSessions(scope, tx),
    };
  }

  /** Completed sessions and sessions whose appointment still stands. */
  private async activeSessionIds(
    scope: Scope,
    checkout: CoachingBookingCheckout,
    sessions: CoachingSessionRecord[],
    tx?: TransactionContext
  ) {
    const appointments = await this.holds.listAppointments(
      {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        holdIds: sessions.map((session) => coachingSessionHoldId(session, checkout)),
      },
      tx
    );
    const standing = new Set(
      appointments
        .filter(({ booking }) => booking && ["CONFIRMED", "COMPLETED"].includes(booking.status))
        .map(({ id }) => id)
    );
    return new Set(
      sessions
        .filter(
          (session) =>
            session.status === "completed" || standing.has(coachingSessionHoldId(session, checkout))
        )
        .map(({ id }) => id)
    );
  }

  private async reserve(
    scope: Scope,
    checkout: CoachingBookingCheckout & { programme: Programme },
    { sequenceNo, startAt, actorUserId }: Reservation,
    replaced: CoachingSessionRecord | null,
    tx: TransactionContext
  ): Promise<CoachingSessionRecord> {
    const { tenantId, workspaceId, engagementId } = scope;
    const { programme } = checkout;
    const now = this.clock.now();
    const endAt = new Date(startAt.getTime() + programme.durationMinutes * 60_000);
    const hold = {
      startAt: new Date(startAt.getTime() - programme.bufferBeforeMinutes * 60_000),
      endAt: new Date(endAt.getTime() + programme.bufferAfterMinutes * 60_000),
      expiresAt: new Date(now.getTime() + holdMs),
    };
    if (hold.startAt <= hold.expiresAt) {
      throw new BadRequestException("Choose a later time for this session.");
    }
    if (
      await this.availability.hasBlackout(tenantId, programme.resourceId, hold.startAt, hold.endAt)
    ) {
      throw new ConflictException("The coach is unavailable at this time.");
    }
    const holdId = this.ids.newId();
    await this.holds.create(
      {
        tenantId,
        workspaceId,
        holdId,
        ...hold,
        serviceOfferingId: checkout.serviceOfferingId,
        resourceId: programme.resourceId,
        clientPartyId: checkout.clientPartyId,
        clientName: checkout.clientName,
        clientEmail: checkout.clientEmail,
      },
      tx
    );
    const booking = await this.bookings.confirmCoachingHold(
      { holdId, bookedByPartyId: checkout.clientPartyId },
      { tenantId, workspaceId, userId: actorUserId ?? checkout.authorizedByUserId },
      tx
    );
    await this.meetings.assignHost(
      { tenantId, workspaceId, bookingId: booking.id },
      checkout.coachUserId,
      tx
    );
    const appointment = {
      status: "scheduled" as const,
      bookingHoldId: holdId,
      startAt,
      endAt,
      meetingProvider: null,
      meetingLink: null,
      meetingIssuedAt: null,
      updatedAt: now,
    };
    const session = replaced
      ? await this.repo.updateSession({ ...replaced, ...appointment }, tx)
      : await this.repo.createSession(
          {
            id: this.ids.newId(),
            tenantId,
            workspaceId,
            engagementId,
            sequenceNo,
            ...appointment,
            prepAccessTokenHash: null,
            prepRequestedAt: null,
            prepSubmittedAt: null,
            prepDocumentId: null,
            debriefAccessTokenHash: null,
            debriefRequestedAt: null,
            debriefSubmittedAt: null,
            debriefDocumentId: null,
            completedAt: null,
            createdAt: now,
          },
          tx
        );
    await this.checkouts.bindPreparationBooking(scope, booking.id, session.id, tx);
    if (checkout.prep && !session.prepRequestedAt && !session.prepSubmittedAt) {
      await enqueuePaidCoachingPrep(
        this.outbox,
        { ...scope, sessionId: session.id },
        coachingPrepDueAt(startAt, checkout.prep.hoursBeforeSession),
        tx
      );
    }
    await this.repo.createTimelineEntry(
      {
        id: this.ids.newId(),
        ...scope,
        eventType: SESSION_SCHEDULED,
        stateFrom: null,
        stateTo: null,
        actorUserId,
        metadata: { sessionId: session.id, sequenceNo, bookingId: booking.id },
        occurredAt: now,
        createdAt: now,
      },
      tx
    );
    await this.audit.log(
      {
        tenantId,
        userId: actorUserId ?? "system",
        action: SESSION_SCHEDULED,
        entityType: "CoachingSession",
        entityId: session.id,
        metadata: { engagementId, sequenceNo, bookingId: booking.id },
      },
      tx
    );
    return session;
  }
}
