import { Body, Controller, Get, Post, Query, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import {
  CrmReportQuerySchema,
  DealBoardGuidanceInputSchema,
  CrmFollowUpSelectionSchema,
  ApplyCrmFollowUpSchema,
  SetCrmFollowUpRuleSchema,
} from "@corely/contracts";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity";
import { RbacGuard, RequirePermission } from "../../../identity/adapters/http/rbac.guard";
import { EntitlementGuard, RequireApp } from "../../../platform/public";
import { AllowSurfaces } from "../../../../shared/surface";
import { buildUseCaseContext } from "../../../../shared/http/usecase-mappers";
import { CrmFollowUpTriggerService } from "../../application/services/crm-follow-up-trigger.service";
import { CrmOperationalReportService } from "../../application/services/crm-operational-report.service";
import { DealBoardGuidanceService } from "../../application/services/deal-board-guidance.service";
import {
  CrmReviewedFollowUpService,
  CRM_BOARD_GUIDANCE_RUN_ID,
} from "../../application/services/crm-reviewed-follow-up.service";
@AllowSurfaces("platform", "crm")
@Controller("crm/reports")
@UseGuards(CliSessionGuard, AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
export class CrmOperationalReportController {
  constructor(
    private readonly reports: CrmOperationalReportService,
    private readonly followUps: CrmReviewedFollowUpService,
    private readonly triggers: CrmFollowUpTriggerService,
    private readonly guidance: DealBoardGuidanceService
  ) {}
  @Get("follow-up-rule")
  @RequirePermission(
    "crm.automations.manage",
    "crm.deals.read",
    "crm.activities.read",
    "crm.activities.manage"
  )
  rule(@Req() req: Request) {
    return this.triggers.get(buildUseCaseContext(req));
  }
  @Post("follow-up-rule")
  @RequirePermission(
    "crm.automations.manage",
    "crm.deals.read",
    "crm.activities.read",
    "crm.activities.manage"
  )
  configureRule(@Body() body: unknown, @Req() req: Request) {
    return this.triggers.set(SetCrmFollowUpRuleSchema.parse(body), buildUseCaseContext(req));
  }
  @Get("operational")
  @RequirePermission("crm.reports.read", "crm.deals.read", "crm.activities.read")
  report(@Query() query: unknown, @Req() req: Request) {
    return this.reports.report(CrmReportQuerySchema.parse(query), buildUseCaseContext(req));
  }
  @Post("deal-board/guidance")
  @RequirePermission("crm.deals.read")
  explainBoardDeal(@Body() body: unknown, @Req() req: Request) {
    return this.guidance.explain(
      DealBoardGuidanceInputSchema.parse(body),
      buildUseCaseContext(req)
    );
  }
  @Post("deal-board/follow-ups/review")
  @RequirePermission("crm.deals.read", "crm.activities.read", "crm.activities.manage")
  reviewBoardFollowUp(@Body() body: unknown, @Req() req: Request) {
    return this.followUps.propose(
      CrmFollowUpSelectionSchema.parse(body),
      buildUseCaseContext(req),
      CRM_BOARD_GUIDANCE_RUN_ID
    );
  }
  @Post("deal-board/follow-ups/apply")
  @RequirePermission("crm.deals.read", "crm.activities.read", "crm.activities.manage")
  applyBoardFollowUp(@Body() body: unknown, @Req() req: Request) {
    const input = ApplyCrmFollowUpSchema.parse(body);
    return this.followUps.apply(
      input.proposal,
      buildUseCaseContext(req),
      input.confirmed,
      CRM_BOARD_GUIDANCE_RUN_ID
    );
  }
  @Post("follow-ups/review")
  @RequirePermission("crm.deals.read", "crm.activities.read", "crm.activities.manage")
  review(@Body() body: unknown, @Req() req: Request) {
    return this.followUps.propose(CrmFollowUpSelectionSchema.parse(body), buildUseCaseContext(req));
  }
  @Post("follow-ups/apply")
  @RequirePermission("crm.deals.read", "crm.activities.read", "crm.activities.manage")
  apply(@Body() body: unknown, @Req() req: Request) {
    const input = ApplyCrmFollowUpSchema.parse(body);
    return this.followUps.apply(input.proposal, buildUseCaseContext(req), input.confirmed);
  }
}
