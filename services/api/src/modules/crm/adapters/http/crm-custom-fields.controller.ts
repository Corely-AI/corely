import { Body, Controller, Get, Param, Put, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { CrmFieldTargetSchema, SetCrmFieldsSchema } from "@corely/contracts";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity";
import { RbacGuard, RequirePermission } from "../../../identity/adapters/http/rbac.guard";
import { EntitlementGuard, RequireApp } from "../../../platform/public";
import { AllowSurfaces } from "../../../../shared/surface";
import { buildUseCaseContext } from "../../../../shared/http/usecase-mappers";
import { CrmCustomFieldsService } from "../../application/services/crm-custom-fields.service";
@AllowSurfaces("platform", "crm")
@Controller("crm/custom-fields")
@UseGuards(CliSessionGuard, AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
@RequirePermission("crm.deals.read")
export class CrmCustomFieldsController {
  constructor(private readonly fields: CrmCustomFieldsService) {}
  @Get(":type/:id")
  get(@Param() params: Record<string, string>, @Req() req: Request) {
    return this.fields.get(CrmFieldTargetSchema.parse(params), buildUseCaseContext(req));
  }
  @Put(":type/:id")
  @RequirePermission("crm.deals.read", "crm.deals.manage")
  set(@Param() params: Record<string, string>, @Body() body: unknown, @Req() req: Request) {
    return this.fields.set(
      CrmFieldTargetSchema.parse(params),
      SetCrmFieldsSchema.parse(body),
      buildUseCaseContext(req)
    );
  }
}
