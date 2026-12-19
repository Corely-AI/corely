import { Body, Controller, Delete, Get, Param, Post, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { SaveDealViewSchema, DeleteDealViewSchema, EditDealCellSchema } from "@corely/contracts";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity";
import {
  RbacGuard,
  RequirePermission,
  hasAuthorizedPermission,
} from "../../../identity/adapters/http/rbac.guard";
import { EntitlementGuard, RequireApp } from "../../../platform/public";
import { buildUseCaseContext } from "../../../../shared/http/usecase-mappers";
import { AllowSurfaces } from "../../../../shared/surface";
import { DealViewsService } from "../../application/services/deal-views.service";
import { DealCellEditService } from "../../application/services/deal-cell-edit.service";

@AllowSurfaces("platform", "crm")
@Controller("crm")
@UseGuards(CliSessionGuard, AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
export class DealViewsController {
  constructor(
    private readonly views: DealViewsService,
    private readonly cells: DealCellEditService
  ) {}
  @Get("deal-views")
  @RequirePermission("crm.deals.read")
  list(@Req() req: Request) {
    return this.views.list(buildUseCaseContext(req));
  }
  @Post("deal-views")
  @RequirePermission("crm.deals.read")
  save(@Body() body: unknown, @Req() req: Request) {
    return this.views.save(
      SaveDealViewSchema.parse(body),
      hasAuthorizedPermission(req, "crm.views.manage"),
      buildUseCaseContext(req)
    );
  }
  @Delete("deal-views/:id")
  @RequirePermission("crm.deals.read")
  remove(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.views.remove(
      z.string().uuid().parse(id),
      DeleteDealViewSchema.parse(body),
      hasAuthorizedPermission(req, "crm.views.manage"),
      buildUseCaseContext(req)
    );
  }
  @Post("deals/:id/edit-cell")
  @RequirePermission("crm.deals.manage")
  edit(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.cells.edit(id, EditDealCellSchema.parse(body), buildUseCaseContext(req));
  }
}
