import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { DomainToolPort, ToolKind } from "../../../ai-copilot/application/ports/domain-tool.port";
import { GetDealByIdUseCase } from "../../application/use-cases/get-deal-by-id/get-deal-by-id.usecase";
import { GetTimelineUseCase } from "../../application/use-cases/get-timeline/get-timeline.usecase";

const InputSchema = z.object({
  dealId: z.string().describe("The ID of the deal to summarize"),
});

@Injectable()
export class GetDealSummaryTool implements DomainToolPort {
  name = "crm_get_deal_summary";
  description = "Get a summary of a deal including details and recent timeline events.";
  inputSchema = InputSchema;
  kind: ToolKind = "server";
  appId = "crm";
  requiredPermissions = ["crm.deals.read", "crm.activities.read"];
  needsApproval = false;

  constructor(
    private readonly getDeal: GetDealByIdUseCase,
    private readonly getTimeline: GetTimelineUseCase
  ) {}

  execute = async (params: {
    tenantId: string;
    workspaceId?: string;
    userId: string;
    input: unknown;
  }) => {
    const { dealId } = InputSchema.parse(params.input);

    const dealResult = await this.getDeal.execute(
      { dealId },
      { tenantId: params.tenantId, workspaceId: params.workspaceId, userId: params.userId }
    );
    if ("error" in dealResult) {
      throw dealResult.error;
    }

    const timelineResult = await this.getTimeline.execute(
      { entityType: "deal", entityId: dealId, limit: 5 },
      { tenantId: params.tenantId, workspaceId: params.workspaceId, userId: params.userId }
    );
    if ("error" in timelineResult) {
      throw timelineResult.error;
    }

    return {
      deal: dealResult.value.deal,
      recentEvents: timelineResult.value.items,
    };
  };
}
