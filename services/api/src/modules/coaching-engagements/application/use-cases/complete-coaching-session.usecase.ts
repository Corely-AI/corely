import {
  BaseUseCase,
  ConflictError,
  ForbiddenError,
  type AuditPort,
  type ClockPort,
  type IdGeneratorPort,
  type LoggerPort,
  type OutboxPort,
  type Result,
  type UnitOfWorkPort,
  type TransactionContext,
  type UseCaseContext,
  type UseCaseError,
  err,
  ok,
} from "@corely/kernel";
import {
  type CompleteCoachingSessionInput,
  type CompleteCoachingSessionOutput,
  COACHING_EVENTS,
} from "@corely/contracts";
import { hasRemainingProgrammeSessions } from "../../domain/coaching-programme";
import { resolvePostSessionStatus } from "../../domain/coaching-state.machine";
import type { ExtKvPort } from "@corely/data";
import type { CoachingBookingHolds } from "../../../booking/public";
import { coachingSessionHoldId, coachingSessionTimes } from "../coaching-session-times";
import type { CoachingBookingCheckoutStore } from "../../infrastructure/persist/coaching-booking-checkout.store";
import { coachingSessionStorage } from "../coaching-session-private-storage";
import { toCoachingEngagementDto, toCoachingSessionDto } from "../mappers/coaching-dto.mapper";
import { type CoachingEngagementRepositoryPort } from "../ports/coaching-engagement-repository.port";

export class CompleteCoachingSessionUseCase extends BaseUseCase<
  CompleteCoachingSessionInput,
  CompleteCoachingSessionOutput
> {
  constructor(
    private readonly deps: {
      logger: LoggerPort;
      repo: CoachingEngagementRepositoryPort & {
        lockSession(tenantId: string, sessionId: string, tx: TransactionContext): Promise<void>;
      };
      privateStorage: ExtKvPort;
      checkouts: Pick<CoachingBookingCheckoutStore, "getByEngagement">;
      bookings: Pick<CoachingBookingHolds, "lockConfirmedAppointment">;
      idGenerator: IdGeneratorPort;
      clock: ClockPort;
      audit: AuditPort;
      outbox: OutboxPort;
      uow: UnitOfWorkPort;
    }
  ) {
    super({ logger: deps.logger });
  }

  protected async handle(
    input: CompleteCoachingSessionInput,
    ctx: UseCaseContext
  ): Promise<Result<CompleteCoachingSessionOutput, UseCaseError>> {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      return err(new ForbiddenError("A signed-in coach and workspace are required"));
    }

    const target = await this.deps.repo.findSessionById(tenantId, workspaceId, input.sessionId);
    if (!target || target.engagement.coachUserId !== userId) {
      return err(new ForbiddenError("Not authorized to complete this session"));
    }
    const engagementScope = { tenantId, workspaceId, engagementId: target.engagement.id };

    return this.deps.uow.withinTransaction(async (tx) => {
      // Sessions of one programme share the engagement status.
      await this.deps.repo.lockInvoiceIssuance(engagementScope, tx);
      await this.deps.repo.lockSession(tenantId, input.sessionId, tx);
      const session = await this.deps.repo.findSessionById(
        tenantId,
        workspaceId,
        input.sessionId,
        tx
      );
      if (!session || session.engagement.coachUserId !== userId) {
        return err(new ForbiddenError("Not authorized to complete this session"));
      }
      if (session.status === "completed") {
        return ok({
          session: toCoachingSessionDto(session),
          engagement: toCoachingEngagementDto(session.engagement, session.engagement.offer),
        });
      }
      if (
        session.status !== "scheduled" ||
        !["confirmed", "ready", "prep_pending"].includes(session.engagement.status)
      ) {
        return err(new ConflictError("Only confirmed scheduled sessions can be completed"));
      }

      const checkout = await this.deps.checkouts.getByEngagement(engagementScope, tx);
      let times = { startAt: session.startAt, endAt: session.endAt };
      if (checkout) {
        const appointment = await this.deps.bookings.lockConfirmedAppointment(
          { tenantId, workspaceId, holdId: coachingSessionHoldId(session, checkout) },
          tx
        );
        if (!appointment) {
          return err(new ConflictError("Only confirmed scheduled sessions can be completed"));
        }
        times = coachingSessionTimes(session, appointment.hold, appointment.booking);
      }
      const now = this.deps.clock.now();
      if (times.startAt > now) {
        return err(new ConflictError("The scheduled session has not started"));
      }
      const previousStatus = session.engagement.status;
      session.startAt = times.startAt;
      session.endAt = times.endAt;
      session.status = "completed";
      session.completedAt = now;
      session.updatedAt = now;
      const programmeContinues = checkout?.programme
        ? hasRemainingProgrammeSessions(
            checkout.programme,
            await this.deps.repo.listEngagementSessions(engagementScope, tx),
            session.id
          )
        : false;
      session.engagement.status = programmeContinues
        ? "confirmed"
        : resolvePostSessionStatus(session.engagement.offer);
      session.engagement.updatedAt = now;

      if (input.notes) {
        await this.deps.privateStorage.set(
          {
            ...coachingSessionStorage(tenantId, workspaceId, session.id, "notes"),
            value: input.notes,
          },
          tx
        );
      }
      let debriefDueAt: string | undefined;
      if (session.engagement.offer.debriefTemplate) {
        debriefDueAt = new Date(
          now.getTime() + (checkout?.debrief?.delayMinutes ?? 20) * 60_000
        ).toISOString();
      }

      await this.deps.repo.updateSession(session, tx);
      await this.deps.repo.updateEngagement(session.engagement, tx);
      await this.deps.repo.createTimelineEntry(
        {
          id: this.deps.idGenerator.newId(),
          tenantId,
          workspaceId,
          engagementId: session.engagement.id,
          eventType: COACHING_EVENTS.SESSION_COMPLETED,
          stateFrom: previousStatus,
          stateTo: session.engagement.status,
          actorUserId: userId,
          metadata: { sessionId: session.id, debriefDueAt },
          occurredAt: now,
          createdAt: now,
        },
        tx
      );
      await this.deps.audit.log(
        {
          tenantId,
          userId,
          action: "coaching.session.complete",
          entityType: "CoachingSession",
          entityId: session.id,
          metadata: { engagementId: session.engagement.id },
        },
        tx
      );
      const debriefScheduled = Boolean(checkout && debriefDueAt);
      if (checkout && debriefDueAt) {
        await this.deps.outbox.enqueue(
          {
            tenantId,
            eventType: COACHING_EVENTS.DEBRIEF_REQUESTED,
            correlationId: ctx.correlationId,
            availableAt: new Date(debriefDueAt),
            dispatch: "outbox-only",
            payload: { workspaceId, engagementId: session.engagement.id, sessionId: session.id },
          },
          tx
        );
      }
      await this.deps.outbox.enqueue(
        {
          tenantId,
          eventType: COACHING_EVENTS.SESSION_COMPLETED,
          correlationId: ctx.correlationId,
          payload: {
            workspaceId,
            engagementId: session.engagement.id,
            sessionId: session.id,
            debriefDueAt,
            ...(debriefScheduled ? { debriefScheduled } : {}),
          },
        },
        tx
      );
      return ok({
        session: toCoachingSessionDto(session),
        engagement: toCoachingEngagementDto(session.engagement, session.engagement.offer),
      });
    });
  }
}
