import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
} from "@nestjs/common";
import { BudgetDraftSchema, BudgetMonthSchema, BudgetPublishSchema } from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  OUTBOX_PORT,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type UseCaseContext,
} from "@corely/kernel";
import { createHash } from "node:crypto";
import { BudgetPlanError, draftBudget, publishBudget } from "../domain/budget-plan";
import { BUDGET_PLANS, type BudgetPlansPort } from "./budget-plans.port";
import { BudgetsAccessService } from "./budgets-access.service";

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

@Injectable()
export class BudgetPlansUseCase {
  constructor(
    private readonly access: BudgetsAccessService,
    @Inject(BUDGET_PLANS) private readonly repo: BudgetPlansPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async list(ctx: UseCaseContext) {
    const auth = await this.access.authorize(ctx);
    return { periods: await this.repo.list(auth), canManage: auth.canManage };
  }

  async detail(rawMonth: string, ctx: UseCaseContext) {
    const auth = await this.access.authorize(ctx);
    const month = BudgetMonthSchema.parse(rawMonth);
    return {
      versions: await this.repo.history(auth, month),
      canManage: auth.canManage,
      canPublish: auth.canPublish,
    };
  }

  async write(
    action: "draft" | "publish",
    rawMonth: string,
    raw: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ) {
    const initial = await this.access.authorize(ctx);
    const month = BudgetMonthSchema.parse(rawMonth);
    const command =
      action === "draft"
        ? { action, input: BudgetDraftSchema.parse(raw) }
        : { action, input: BudgetPublishSchema.parse(raw) };
    if (!key || !/^[a-zA-Z0-9._:-]{1,128}$/.test(key)) {
      throw new BadRequestException("A valid Idempotency-Key is required.");
    }
    const replayKey = digest([initial.userId, key]);
    const fingerprint = digest(command);

    try {
      return await this.repo.transaction(initial, month, async (tx) => {
        const auth = await this.access.authorize(ctx, tx);
        if (!(action === "draft" ? auth.canManage : auth.canPublish)) {
          throw new ForbiddenException("Budget change permission required");
        }
        const replay = await this.repo.replay(auth, month, replayKey, tx);
        if (replay) {
          if (replay.fingerprint !== fingerprint) {
            throw new ConflictException(
              "This idempotency key was already used for a different change."
            );
          }
          return this.repo.version(auth, month, replay.version, tx);
        }
        const period = await this.repo.period(auth, month, tx);
        const current = period
          ? await this.repo.version(auth, month, period.currentVersion, tx)
          : null;
        const lastPublished = period?.publishedVersion;
        const published = lastPublished
          ? await this.repo.version(auth, month, lastPublished, tx)
          : null;
        const context = {
          month,
          current,
          published,
          actorId: auth.userId,
          recordedAt: this.clock.now().toISOString(),
        };
        const version =
          command.action === "draft"
            ? draftBudget(command.input, context)
            : publishBudget(command.input, context);
        await this.repo.save(
          auth,
          version,
          {
            month,
            currentVersion: version.version,
            publishedVersion:
              version.status === "published" ? version.version : (lastPublished ?? null),
          },
          { key: replayKey, fingerprint, version: version.version },
          tx
        );

        const actionName =
          version.status === "published" ? "budgets.plan.published" : "budgets.plan.drafted";
        const metadata = {
          workspaceId: auth.workspaceId,
          month,
          version: version.version,
          effectiveFrom: version.effectiveFrom,
        };
        await this.audit.log(
          {
            tenantId: auth.tenantId,
            userId: auth.userId,
            entityType: "BudgetPlan",
            entityId: `${auth.workspaceId}:${month}`,
            action: actionName,
            metadata: { ...metadata, reason: version.reason },
          },
          tx
        );
        await this.outbox.enqueue(
          {
            tenantId: auth.tenantId,
            eventType: actionName,
            payload: metadata,
            dispatch: "outbox-only",
          },
          tx
        );
        return version;
      });
    } catch (error) {
      if (error instanceof BudgetPlanError) {
        throw error.conflict
          ? new ConflictException(error.message)
          : new BadRequestException(error.message);
      }
      throw error;
    }
  }
}
