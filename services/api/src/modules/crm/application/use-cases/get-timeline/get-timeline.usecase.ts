import { Injectable } from "@nestjs/common";
import { CrmRecordLinksService } from "../../services/crm-record-links.service";
import {
  BaseUseCase,
  type LoggerPort,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  ValidationError,
  RequireTenant,
  ok,
} from "@corely/kernel";
import type { GetTimelineInput, GetTimelineOutput } from "@corely/contracts";
import type { ActivityRepoPort } from "../../ports/activity-repository.port";

@RequireTenant()
@Injectable()
export class GetTimelineUseCase extends BaseUseCase<GetTimelineInput, GetTimelineOutput> {
  constructor(
    private readonly activityRepo: ActivityRepoPort,
    logger: LoggerPort,
    private readonly links: CrmRecordLinksService
  ) {
    super({ logger });
  }

  protected validate(input: GetTimelineInput): GetTimelineInput {
    if (!input.entityId) {
      throw new ValidationError("entityId is required");
    }
    if (!input.entityType || !["lead", "party", "deal"].includes(input.entityType)) {
      throw new ValidationError("entityType must be 'lead', 'party' or 'deal'");
    }
    return input;
  }

  protected async handle(
    input: GetTimelineInput,
    ctx: UseCaseContext
  ): Promise<Result<GetTimelineOutput, UseCaseError>> {
    await this.links.assertValid(ctx.tenantId, {
      dealId: input.entityType === "deal" ? input.entityId : undefined,
      partyId: input.entityType === "party" ? input.entityId : undefined,
      leadId: input.entityType === "lead" ? input.entityId : undefined,
    });
    const result = await this.activityRepo.getTimeline(
      ctx.tenantId,
      input.entityType,
      input.entityId,
      input.limit,
      input.cursor,
      input.includeRelatedDeals ?? input.entityType !== "party",
      input.includePartyRecords ?? input.entityType === "party",
      input.filter ?? "ALL",
      input.entityType === "party"
        ? await this.links.groupIds(ctx.tenantId, input.entityId)
        : undefined,
      ctx.workspaceId
    );

    const items = result.items.map((item) => ({
      ...item,
      timestamp: item.timestamp.toISOString(),
    }));

    return ok({
      items,
      nextCursor: result.nextCursor ?? null,
    });
  }
}
