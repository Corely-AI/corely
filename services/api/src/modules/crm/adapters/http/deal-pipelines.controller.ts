import { Body, Controller, Get, Param, Patch, Post, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import {
  CreateDealPipelineSchema,
  DealPipelineIdSchema,
  UpdateDealPipelineSchema,
} from "@corely/contracts";
import { buildUseCaseContext } from "../../../../shared/http/usecase-mappers";
import { AuthGuard } from "@/modules/identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity";
import {
  RbacGuard,
  RequireAnyPermission,
  RequirePermission,
} from "@/modules/identity/adapters/http/rbac.guard";
import { AllowSurfaces } from "@/shared/surface";
import { EntitlementGuard, RequireApp } from "../../../platform/public";
import { DealPipelineService } from "../../application/deal-pipeline.service";

@AllowSurfaces("platform", "crm")
@Controller("crm/pipelines")
@UseGuards(CliSessionGuard, AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
export class DealPipelinesController {
  constructor(private readonly pipelines: DealPipelineService) {}

  @Get()
  @RequireAnyPermission("crm.deals.read", "crm.deals.manage", "crm.pipelines.manage")
  list(@Req() req: Request) {
    return this.pipelines.list(buildUseCaseContext(req).tenantId);
  }

  @Get(":id")
  @RequireAnyPermission("crm.deals.read", "crm.deals.manage", "crm.pipelines.manage")
  get(@Param("id") id: string, @Req() req: Request) {
    return this.pipelines.getById(
      buildUseCaseContext(req).tenantId,
      DealPipelineIdSchema.parse(id)
    );
  }

  @Post()
  @RequirePermission("crm.pipelines.manage")
  create(@Body() body: unknown, @Req() req: Request) {
    return this.pipelines.create(CreateDealPipelineSchema.parse(body), buildUseCaseContext(req));
  }

  @Patch(":id")
  @RequirePermission("crm.pipelines.manage")
  update(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.pipelines.update(
      DealPipelineIdSchema.parse(id),
      UpdateDealPipelineSchema.parse(body),
      buildUseCaseContext(req)
    );
  }
}
