import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity";
import { RbacGuard, RequirePermission } from "../../../identity/adapters/http/rbac.guard";
import { EntitlementGuard, RequireApp } from "../../../platform/public";
import { AllowSurfaces } from "../../../../shared/surface";
import { buildUseCaseContext } from "../../../../shared/http/usecase-mappers";
import { CrmAudienceService } from "../../application/services/crm-audience.service";

@AllowSurfaces("platform", "crm")
@Controller("crm/segments")
@UseGuards(CliSessionGuard, AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
export class CrmSegmentsController {
  constructor(private readonly audience: CrmAudienceService) {}

  @Get()
  @RequirePermission("crm.deals.read", "party.customers.read")
  list(@Req() req: Request) {
    return this.audience.listSegments(buildUseCaseContext(req));
  }

  @Get("assignment-options")
  @RequirePermission("crm.deals.read", "party.customers.read")
  assignmentOptions(@Req() req: Request, @Query("cursor") cursor?: string) {
    return this.audience.assignmentOptions(buildUseCaseContext(req), cursor);
  }

  @Post(":id/people")
  @RequirePermission(
    "crm.deals.read",
    "crm.deals.manage",
    "party.customers.read",
    "party.customers.manage"
  )
  addPerson(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    return this.audience.addPerson(buildUseCaseContext(req), id, body);
  }

  @Post()
  @RequirePermission("crm.deals.manage", "party.customers.read")
  create(@Body() body: unknown, @Req() req: Request) {
    return this.audience.createSegment(buildUseCaseContext(req), body);
  }

  @Get(":id")
  @RequirePermission("crm.deals.read", "party.customers.read")
  get(@Param("id") id: string, @Req() req: Request) {
    return this.audience.getSegment(buildUseCaseContext(req), id);
  }
}

@AllowSurfaces("platform", "crm")
@Controller("crm/suppressions")
@UseGuards(CliSessionGuard, AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
@RequirePermission("crm.audience.manage")
export class CrmSuppressionsController {
  constructor(private readonly audience: CrmAudienceService) {}

  @Get()
  list(@Query() query: Record<string, unknown>, @Req() req: Request) {
    return this.audience.listSuppressions(buildUseCaseContext(req), query);
  }

  @Post()
  add(@Body() body: unknown, @Req() req: Request) {
    return this.audience.addSuppression(buildUseCaseContext(req), body);
  }

  @Post(":id/remove")
  remove(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.audience.removeSuppression(buildUseCaseContext(req), id, body);
  }
}
