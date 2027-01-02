import { ForbiddenError, NotFoundError, ValidationFailedError } from "@corely/domain";
import { RequireTenant, type UseCaseContext, type UnitOfWorkPort } from "@corely/kernel";
import type { BulkUpsertAttendanceInput } from "@corely/contracts";
import type { ClassesRepositoryPort } from "../ports/classes-repository.port";
import type { IdempotencyStoragePort } from "../ports/idempotency.port";
import type { IdGeneratorPort } from "../ports/id-generator.port";
import type { ClockPort } from "../ports/clock.port";
import type { AuditPort } from "../ports/audit.port";
import type { ClassesSettingsRepositoryPort } from "../ports/classes-settings-repository.port";
import { resolveTenantScope } from "../helpers/resolve-scope";
import { runKeyedWrite } from "../helpers/keyed-write";
import { assertCanClasses } from "../../policies/assert-can-classes";
import { resolveBillableForStatus } from "../../domain/rules/attendance.rules";
import { getMonthKeyForInstant } from "../helpers/billing-period";
import type { ClassAttendanceEntity } from "../../domain/entities/classes.entities";
import { DEFAULT_PREPAID_SETTINGS, normalizeBillingSettings } from "../helpers/billing-settings";
import { monthLockedDetail } from "../helpers/billing-locks";

@RequireTenant()
export class BulkUpsertAttendanceUseCase {
  private readonly actionKey = "classes.attendance.bulk-upsert";

  constructor(
    private readonly repo: ClassesRepositoryPort,
    private readonly settingsRepo: ClassesSettingsRepositoryPort,
    private readonly audit: AuditPort,
    private readonly idempotency: IdempotencyStoragePort,
    private readonly idGenerator: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly uow: UnitOfWorkPort
  ) {}

  async execute(
    input: BulkUpsertAttendanceInput & { sessionId: string },
    ctx: UseCaseContext
  ): Promise<ClassAttendanceEntity[]> {
    assertCanClasses(ctx, "classes.write");
    const { tenantId, workspaceId } = resolveTenantScope(ctx);

    if (!input.items?.length) {
      throw new ValidationFailedError("items are required", [
        { message: "items are required", members: ["items"] },
      ]);
    }

    const session = await this.repo.findSessionById(tenantId, workspaceId, input.sessionId);
    if (!session) {
      throw new NotFoundError("Session not found", { code: "Classes:SessionNotFound" });
    }

    const settings = normalizeBillingSettings(
      (await this.settingsRepo.getSettings(tenantId, workspaceId)) ?? DEFAULT_PREPAID_SETTINGS
    );

    return runKeyedWrite(
      { uow: this.uow, idempotency: this.idempotency },
      {
        actionKey: this.actionKey,
        tenantId,
        workspaceId,
        key: input.idempotencyKey,
        toJson: (result) => this.toJson(result),
        fromJson: (body) => this.fromJson(body),
        isOwn: (result) =>
          result.length > 0 && result.every((item) => item.workspaceId === workspaceId),
        write: async (tx) => {
          // Checked here so that a repeat still gets its first result after the month is locked.
          if (settings.billingBasis === "ATTENDED_SESSIONS") {
            const monthKey = getMonthKeyForInstant(session.startsAt);
            const locked = await this.repo.isMonthLocked(tenantId, workspaceId, monthKey, tx);
            if (locked) {
              const existing = await this.repo.listAttendanceBySession(
                tenantId,
                workspaceId,
                input.sessionId,
                tx
              );
              const existingByEnrollment = new Map(
                existing.map((item) => [item.enrollmentId, item])
              );

              const hasBillingImpact = input.items.some((item) => {
                const current = existingByEnrollment.get(item.enrollmentId);
                const nextBillable = resolveBillableForStatus(item.status, item.billable);
                if (!current) {
                  return true;
                }
                return current.status !== item.status || current.billable !== nextBillable;
              });

              if (hasBillingImpact) {
                const detail = monthLockedDetail(settings.billingMonthStrategy);
                throw new ForbiddenError(detail, "Classes:MonthLocked", { publicMessage: detail });
              }
            }
          }

          const now = this.clock.now();
          const entities: ClassAttendanceEntity[] = input.items.map((item) => ({
            id: this.idGenerator.newId(),
            tenantId,
            workspaceId,
            sessionId: input.sessionId,
            enrollmentId: item.enrollmentId,
            status: item.status,
            billable: resolveBillableForStatus(item.status, item.billable),
            note: item.note ?? null,
            createdAt: now,
            updatedAt: now,
          }));

          const saved = await this.repo.bulkUpsertAttendance(
            tenantId,
            workspaceId,
            input.sessionId,
            entities,
            tx
          );

          await this.audit.log(
            {
              tenantId,
              userId: ctx.userId ?? "system",
              action: "classes.attendance.bulk_updated",
              entityType: "ClassSession",
              entityId: input.sessionId,
              metadata: { count: saved.length },
            },
            tx
          );

          return saved;
        },
      }
    );
  }

  private toJson(items: ClassAttendanceEntity[]) {
    return items.map((item) => ({
      ...item,
      createdAt: item.createdAt.toISOString(),
      updatedAt: item.updatedAt.toISOString(),
    }));
  }

  private fromJson(body: any): ClassAttendanceEntity[] {
    if (!Array.isArray(body)) {
      return [];
    }
    return body.map((item) => ({
      ...item,
      createdAt: new Date(item.createdAt),
      updatedAt: new Date(item.updatedAt),
    })) as ClassAttendanceEntity[];
  }
}
