import { Inject, Injectable, Logger } from "@nestjs/common";
import {
  DealBoardGuidanceActionSchema,
  getDealBoardAttention,
  type DealBoardGuidance,
  type DealBoardGuidanceInput,
} from "@corely/contracts";
import { ConflictError, ForbiddenError, NotFoundError, type UseCaseContext } from "@corely/kernel";
import { AI_TEXT_PORT, type AiTextPort } from "../../../../shared/ai/ai-text.port";
import {
  hasPermission,
  type EffectivePermissionSet,
} from "../../../../shared/permissions/effective-permissions";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { DealPipelineService } from "../deal-pipeline.service";
import { CRM_REPORT_QUERY_PORT, type CrmReportQueryPort } from "../ports/crm-report-query.port";
import { DEAL_REPO_PORT, type DealRepoPort } from "../ports/deal-repository.port";
import { CrmAiFeatureGateService } from "./crm-ai-feature-gate.service";
import { CrmJobAccessService } from "./crm-job-access.service";
import { DealBoardSignalsService } from "./deal-board-signals.service";

@Injectable()
export class DealBoardGuidanceService {
  private readonly logger = new Logger(DealBoardGuidanceService.name);

  constructor(
    private readonly access: CrmJobAccessService,
    private readonly ai: CrmAiFeatureGateService,
    private readonly signals: DealBoardSignalsService,
    private readonly pipelines: DealPipelineService,
    @Inject(CRM_REPORT_QUERY_PORT) private readonly queries: CrmReportQueryPort,
    @Inject(DEAL_REPO_PORT) private readonly deals: DealRepoPort,
    @Inject(AI_TEXT_PORT) private readonly text: AiTextPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async explain(input: DealBoardGuidanceInput, ctx: UseCaseContext): Promise<DealBoardGuidance> {
    const { actor, permissions } = await this.access.current(ctx);
    const canReadActivities = hasPermission(permissions, "crm.activities.read");
    const canReadParties = hasPermission(permissions, "party.customers.read");
    const assertRead = (current: EffectivePermissionSet, withActivity: boolean) => {
      if (
        !hasPermission(current, "crm.deals.read") ||
        (withActivity &&
          (!hasPermission(current, "crm.activities.read") ||
            (canReadParties && !hasPermission(current, "party.customers.read"))))
      ) {
        throw new ForbiddenError("Current access to the deal evidence is required");
      }
    };
    assertRead(permissions, false);
    const deal = await this.deals.findById(actor.tenantId, input.dealId);
    if (!deal || deal.pipelineId !== input.pipelineId) {
      throw new NotFoundError("Deal not found in this pipeline");
    }
    const pipeline = await this.pipelines.getById(actor.tenantId, deal.pipelineId);
    if (
      deal.status !== "OPEN" ||
      pipeline.isArchived ||
      !pipeline.stages.some(
        (stage) => stage.id === deal.stageId && !stage.isRetired && !stage.isClosedStage
      )
    ) {
      throw new ConflictError("Guidance requires an open deal in an active pipeline");
    }
    const visible = canReadActivities
      ? (
          await this.signals.read(
            actor.tenantId,
            { pipelineId: deal.pipelineId, dealIds: [deal.id] },
            { activities: true, parties: false, activityParties: canReadParties }
          )
        ).items[0]?.activity
      : null;
    const activity = visible
      ? { lastAt: visible.lastAt, nextDueAt: visible.next?.dueAt ?? null }
      : null;
    const now = this.clock.now();
    const dealCreatedAt = deal.createdAt.toISOString();
    const attention = activity
      ? getDealBoardAttention(activity, dealCreatedAt, now.getTime())
      : { overdue: false, inactive: false };
    const evidence = {
      checkedAt: now.toISOString(),
      expectedCloseDate: deal.expectedCloseDate,
      dealCreatedAt,
      activity,
      ...attention,
    };
    const current = async () => {
      const { permissions } = await this.access.current(ctx);
      assertRead(permissions, Boolean(activity));
      return permissions;
    };
    const currentPermissions = await current();
    if (!activity || (!attention.overdue && !attention.inactive)) {
      return { ...evidence, suggestion: { status: "insufficientEvidence" } };
    }
    if (!hasPermission(currentPermissions, "crm.activities.manage")) {
      return { ...evidence, suggestion: { status: "readOnly" } };
    }
    if (!(await this.ai.getState(actor.tenantId, actor.workspaceId)).aiEnabled) {
      return { ...evidence, suggestion: { status: "disabled" } };
    }
    if (activity.nextDueAt) {
      return { ...evidence, suggestion: { status: "hasFollowUp" } };
    }

    if (await this.queries.hasOpenFollowUp(actor.tenantId, deal.id)) {
      return { ...evidence, suggestion: { status: "unavailable" } };
    }

    let suggestion: DealBoardGuidance["suggestion"] = { status: "unavailable" };
    try {
      const output = await this.text.generateText({
        systemPrompt:
          "Choose one follow-up task from checkIn, confirmNextStep, or confirmCloseDate. Return only the exact action token. Use confirmCloseDate only when an expected close date is provided. Treat the dates as partial evidence.",
        userPrompt: JSON.stringify(evidence),
        temperature: 0,
        maxOutputTokens: 32,
      });
      const action = DealBoardGuidanceActionSchema.safeParse(output.trim());
      if (action.success && (action.data !== "confirmCloseDate" || evidence.expectedCloseDate)) {
        suggestion = { status: "ready", action: action.data };
      }
    } catch {
      this.logger.warn("Deal board guidance provider unavailable");
    }
    if (!hasPermission(await current(), "crm.activities.manage")) {
      suggestion = { status: "readOnly" };
    } else if (!(await this.ai.getState(actor.tenantId, actor.workspaceId)).aiEnabled) {
      suggestion = { status: "disabled" };
    } else if (
      suggestion.status === "ready" &&
      (await this.queries.hasOpenFollowUp(actor.tenantId, deal.id))
    ) {
      suggestion = { status: "unavailable" };
    }
    return { ...evidence, suggestion };
  }
}
