import { NotFoundError, ForbiddenError } from "@corely/domain";
import {
  RequireTenant,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import type { UpdateClassSessionInput } from "@corely/contracts";
import type { ClassesRepositoryPort } from "../ports/classes-repository.port";
import type { ClockPort } from "../ports/clock.port";
import type { ClassesSettingsRepositoryPort } from "../ports/classes-settings-repository.port";
import type { AuditPort } from "../ports/audit.port";
import type { IdGeneratorPort } from "../ports/id-generator.port";
import { WRITE_TIMEOUT_MS } from "../helpers/keyed-write";
import { resolveTenantScope } from "../helpers/resolve-scope";
import { assertCanClasses, assertCanSessionManage } from "../../policies/assert-can-classes";
import { getMonthKeyForInstant } from "../helpers/billing-period";
import type {
  ClassSessionEntity,
  ClassAttendanceEntity,
  ClassEnrollmentEntity,
} from "../../domain/entities/classes.entities";
import {
  attachBillingStatusToSession,
  type SessionWithBillingStatus,
} from "../helpers/session-billing-status";
import { DEFAULT_PREPAID_SETTINGS, normalizeBillingSettings } from "../helpers/billing-settings";
import {
  isDoneStatus,
  isScheduledStatusIncluded,
  monthLockedDetail,
} from "../helpers/billing-locks";

type UpdateSessionParams = UpdateClassSessionInput & { sessionId: string };

@RequireTenant()
export class UpdateSessionUseCase {
  constructor(
    private readonly repo: ClassesRepositoryPort,
    private readonly settingsRepo: ClassesSettingsRepositoryPort,
    private readonly audit: AuditPort,
    private readonly clock: ClockPort,
    private readonly idGenerator: IdGeneratorPort,
    private readonly uow: UnitOfWorkPort
  ) {}

  async execute(
    input: UpdateSessionParams,
    ctx: UseCaseContext
  ): Promise<SessionWithBillingStatus> {
    assertCanClasses(ctx, "classes.write");
    assertCanSessionManage(ctx);
    const { tenantId, workspaceId } = resolveTenantScope(ctx);

    const existing = await this.repo.findSessionById(tenantId, workspaceId, input.sessionId);
    if (!existing) {
      throw new NotFoundError("Session not found", { code: "Classes:SessionNotFound" });
    }

    const settings = normalizeBillingSettings(
      (await this.settingsRepo.getSettings(tenantId, workspaceId)) ?? DEFAULT_PREPAID_SETTINGS
    );

    const nextStartsAt = input.startsAt ? new Date(input.startsAt) : existing.startsAt;
    const existingMonth = getMonthKeyForInstant(existing.startsAt);
    const nextMonth = getMonthKeyForInstant(nextStartsAt);
    const statusChanged = typeof input.status !== "undefined" && input.status !== existing.status;
    const monthChanged = Boolean(input.startsAt) && nextMonth !== existingMonth;

    const nextStatus = input.status ?? existing.status;
    const statusImpacting =
      settings.billingBasis === "SCHEDULED_SESSIONS"
        ? statusChanged &&
          isScheduledStatusIncluded(existing.status) !== isScheduledStatusIncluded(nextStatus)
        : statusChanged && isDoneStatus(existing.status) !== isDoneStatus(nextStatus);

    const billingImpactingChange = statusImpacting || monthChanged;

    if (billingImpactingChange) {
      const monthsToCheck = new Set([existingMonth, nextMonth]);
      for (const month of monthsToCheck) {
        const locked = await this.repo.isMonthLocked(tenantId, workspaceId, month);
        if (locked) {
          const detail = monthLockedDetail(settings.billingMonthStrategy);
          throw new ForbiddenError(detail, "Classes:MonthLocked", { publicMessage: detail });
        }
      }
    }

    const autoFill =
      statusChanged &&
      isDoneStatus(nextStatus) &&
      !isDoneStatus(existing.status) &&
      settings.attendanceMode === "AUTO_FULL";
    // Read before the transaction, which would otherwise wait for a second connection.
    const attendees = autoFill
      ? await this.listAttendees(tenantId, workspaceId, existing.classGroupId, nextStartsAt)
      : [];

    // One transaction: a session marked as done without its attendance could not be repaired by
    // repeating the request, because the status would no longer change.
    const updated = await this.uow.withinTransaction(
      async (tx) => {
        const saved = await this.repo.updateSession(
          tenantId,
          workspaceId,
          input.sessionId,
          {
            startsAt: input.startsAt ? nextStartsAt : undefined,
            endsAt: input.endsAt
              ? new Date(input.endsAt)
              : input.endsAt === null
                ? null
                : undefined,
            topic: input.topic ?? undefined,
            notes: input.notes ?? undefined,
            status: input.status ?? undefined,
            type: input.type ?? undefined,
            meetingProvider: input.meetingProvider ?? undefined,
            meetingJoinUrl:
              input.meetingJoinUrl === null
                ? null
                : input.meetingJoinUrl
                  ? input.meetingJoinUrl
                  : undefined,
            meetingExternalId:
              input.meetingExternalId === null
                ? null
                : input.meetingExternalId
                  ? input.meetingExternalId
                  : undefined,
            updatedAt: this.clock.now(),
          },
          tx
        );

        await this.audit.log(
          {
            tenantId,
            userId: ctx.userId ?? "system",
            action: "classes.session.updated",
            entityType: "ClassSession",
            entityId: saved.id,
            metadata: { status: saved.status },
          },
          tx
        );

        await this.autoFillAttendance(saved, attendees, ctx.userId ?? "system", tx);
        return saved;
      },
      { timeoutMs: WRITE_TIMEOUT_MS }
    );

    return attachBillingStatusToSession(this.repo, tenantId, workspaceId, updated);
  }

  /** Active enrolments that cover the session date. */
  private async listAttendees(
    tenantId: string,
    workspaceId: string,
    classGroupId: string,
    sessionDate: Date
  ): Promise<ClassEnrollmentEntity[]> {
    const { items } = await this.repo.listEnrollments(
      tenantId,
      workspaceId,
      { classGroupId, isActive: true },
      { page: 1, pageSize: 1000 }
    );
    return items.filter(
      (item) =>
        !(item.startDate && item.startDate > sessionDate) &&
        !(item.endDate && item.endDate < sessionDate)
    );
  }

  private async autoFillAttendance(
    session: ClassSessionEntity,
    attendees: ClassEnrollmentEntity[],
    userId: string,
    tx: TransactionContext
  ) {
    if (attendees.length === 0) {
      return;
    }
    const { tenantId, workspaceId } = session;

    // Attendance that was already recorded is kept.
    const existingAttendance = await this.repo.listAttendanceBySession(
      tenantId,
      workspaceId,
      session.id,
      tx
    );
    const existingEnrollmentIds = new Set(existingAttendance.map((a) => a.enrollmentId));

    const newAttendance: ClassAttendanceEntity[] = [];
    const now = this.clock.now();

    for (const enrollment of attendees) {
      if (existingEnrollmentIds.has(enrollment.id)) {
        continue;
      }

      newAttendance.push({
        id: this.idGenerator.newId(),
        tenantId,
        workspaceId,
        sessionId: session.id,
        enrollmentId: enrollment.id,
        status: "PRESENT",
        billable: true,
        note: "Auto-filled",
        createdAt: now,
        updatedAt: now,
      });
    }

    if (newAttendance.length > 0) {
      await this.repo.bulkUpsertAttendance(tenantId, workspaceId, session.id, newAttendance, tx);

      await this.audit.log(
        {
          tenantId,
          userId,
          action: "classes.attendance.autofilled",
          entityType: "ClassSession",
          entityId: session.id,
          metadata: { count: newAttendance.length },
        },
        tx
      );
    }
  }
}
