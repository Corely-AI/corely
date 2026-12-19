import { Body, Controller, Get, Param, Post, Put, Query, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { SaveCrmMeetingSchema } from "@corely/contracts";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity";
import { RbacGuard, RequirePermission } from "../../../identity/adapters/http/rbac.guard";
import { EntitlementGuard, RequireApp } from "../../../platform/public";
import { AllowSurfaces } from "../../../../shared/surface";
import { buildUseCaseContext } from "../../../../shared/http/usecase-mappers";
import { CrmCalendarService } from "../../application/services/crm-calendar.service";
@AllowSurfaces("platform", "crm")
@Controller("crm/calendar")
@UseGuards(CliSessionGuard, AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
@RequirePermission("crm.calendar.read", "crm.activities.read", "crm.deals.read")
export class CrmCalendarController {
  constructor(private readonly calendar: CrmCalendarService) {}
  @Get()
  list(@Query("from") from: string, @Query("to") to: string, @Req() req: Request) {
    return this.calendar.list(buildUseCaseContext(req), { from, to });
  }
  @Post()
  @RequirePermission("crm.calendar.manage", "crm.activities.manage")
  create(@Body() body: unknown, @Req() req: Request) {
    return this.calendar.save(buildUseCaseContext(req), SaveCrmMeetingSchema.parse(body));
  }
  @Put(":id")
  @RequirePermission("crm.calendar.manage", "crm.activities.manage")
  update(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.calendar.save(buildUseCaseContext(req), SaveCrmMeetingSchema.parse(body), id);
  }
  @Post(":id/transition")
  @RequirePermission("crm.calendar.manage", "crm.activities.manage")
  transition(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.calendar.transition(buildUseCaseContext(req), id, body);
  }
}
