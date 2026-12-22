import { Injectable } from "@nestjs/common";
import {
  BaseUseCase,
  type ClockPort,
  type LoggerPort,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  ValidationError,
  NotFoundError,
  RequireTenant,
  ok,
  type TransactionalIdempotencyPort,
  type AuditPort,
  type OutboxPort,
} from "@corely/kernel";
import type { CompleteActivityInput, CompleteActivityOutput } from "@corely/contracts";
import type { ActivityRepoPort } from "../../ports/activity-repository.port";
import { toActivityDto } from "../../mappers/activity-dto.mapper";

@RequireTenant()
@Injectable()
export class CompleteActivityUseCase extends BaseUseCase<
  CompleteActivityInput,
  CompleteActivityOutput
> {
  constructor(
    private readonly activityRepo: ActivityRepoPort,
    private readonly clock: ClockPort,
    logger: LoggerPort,
    private readonly commands: TransactionalIdempotencyPort,
    private readonly audit: AuditPort,
    private readonly outbox: OutboxPort
  ) {
    super({ logger });
  }
  protected async handle(
    input: CompleteActivityInput,
    ctx: UseCaseContext
  ): Promise<Result<CompleteActivityOutput, UseCaseError>> {
    if (!input.activityId) {
      throw new ValidationError("activityId is required");
    }
    const result = await this.commands.runTransactional(
      JSON.stringify(["crm.activity.complete", ctx.tenantId, input.activityId]),
      async (tx) => {
        await this.activityRepo.lock(ctx.tenantId, input.activityId, tx);
        const activity = await this.activityRepo.findById(ctx.tenantId, input.activityId, tx);
        if (!activity || activity.metadata?.crmOutreachWorkspaceId) {
          throw new NotFoundError("Activity not found");
        }
        if (activity.metadata?.crmCalendarManaged === true) {
          throw new ValidationError("Use the calendar meeting command");
        }
        if (activity.status === "COMPLETED") {
          return { activity: toActivityDto(activity) };
        }
        if (activity.status === "CANCELED") {
          throw new ValidationError("Cannot complete a canceled activity");
        }
        const now = this.clock.now();
        activity.complete(now, now);
        await this.activityRepo.update(ctx.tenantId, activity, tx);
        const payload = {
          activityId: activity.id,
          dealId: activity.dealId,
          partyId: activity.partyId,
        };
        await this.audit.log(
          {
            tenantId: ctx.tenantId,
            userId: ctx.userId ?? "system",
            action: "crm.activity.completed",
            entityType: "crm.activity",
            entityId: activity.id,
            metadata: payload,
          },
          tx
        );
        await this.outbox.enqueue(
          { tenantId: ctx.tenantId, eventType: "crm.activity.completed", payload },
          tx
        );
        return { activity: toActivityDto(activity) };
      }
    );
    return ok(result);
  }
}
