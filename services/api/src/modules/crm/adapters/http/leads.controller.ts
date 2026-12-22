import {
  ForbiddenException,
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { LeadStatusService } from "../../application/services/lead-status.service";
import type { Request } from "express";
import { CreateLeadUseCase } from "../../application/use-cases/create-lead/create-lead.usecase";
import { ConvertLeadUseCase } from "../../application/use-cases/convert-lead/convert-lead.usecase";
import { ListLeadsUseCase } from "../../application/use-cases/list-leads/list-leads.usecase";
import { GetLeadUseCase } from "../../application/use-cases/get-lead/get-lead.usecase";
import { LeadLinksService } from "../../application/services/lead-links.service";
import {
  UpdateLeadLinksSchema,
  UpdateLeadStatusSchema,
  CreateLeadInputSchema,
  ConvertLeadInputSchema,
} from "@corely/contracts";
import { buildUseCaseContext, mapResultToHttp } from "../../../../shared/http/usecase-mappers";
import { AuthGuard } from "@/modules/identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity";
import {
  RbacGuard,
  RequirePermission,
  hasAuthorizedPermission,
} from "@/modules/identity/adapters/http/rbac.guard";
import { AllowSurfaces } from "@/shared/surface";

import { EntitlementGuard, RequireApp } from "../../../platform/public";

@AllowSurfaces("platform", "crm")
@Controller("crm/leads")
@UseGuards(CliSessionGuard, AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
export class LeadsController {
  constructor(
    private readonly statuses: LeadStatusService,
    private readonly links: LeadLinksService,
    private readonly createLead: CreateLeadUseCase,
    private readonly convertLead: ConvertLeadUseCase,
    private readonly listLeads: ListLeadsUseCase,
    private readonly getLead: GetLeadUseCase
  ) {}

  @Post()
  @RequirePermission("crm.deals.manage")
  async create(@Req() req: Request, @Body() body: unknown) {
    const input = CreateLeadInputSchema.parse(body);
    if (
      (input.personId || input.companyId) &&
      !hasAuthorizedPermission(req, "party.customers.read")
    ) {
      throw new ForbiddenException();
    }
    const ctx = buildUseCaseContext(req);
    const result = await this.createLead.execute(input, ctx);
    return mapResultToHttp(result);
  }

  @Post(":id/status")
  @RequirePermission("crm.deals.manage")
  updateStatus(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    return this.statuses.manual(buildUseCaseContext(req), id, UpdateLeadStatusSchema.parse(body));
  }

  @Post(":id/links")
  @RequirePermission("crm.deals.manage", "party.customers.read")
  updateLinks(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    return this.links.update(id, UpdateLeadLinksSchema.parse(body), buildUseCaseContext(req));
  }
  @Get("history/:partyId")
  @RequirePermission("crm.deals.read", "party.customers.read")
  history(@Req() req: Request, @Param("partyId") id: string) {
    const ctx = buildUseCaseContext(req);
    if (!ctx.tenantId) {
      throw new ForbiddenException();
    }
    return this.links.history(ctx.tenantId, id);
  }
  @Post([":id/convert", ":id/convert-with-deal"])
  @RequirePermission("crm.deals.manage", "party.customers.read")
  async convert(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    return this.runConversion(req, id, body, true);
  }

  @Post(":id/convert-without-deal")
  @RequirePermission("crm.deals.manage", "party.customers.read")
  async convertWithoutDeal(@Req() req: Request, @Param("id") id: string, @Body() body: unknown) {
    return this.runConversion(req, id, body, false);
  }

  private async runConversion(req: Request, id: string, body: unknown, createDeal: boolean) {
    const input = ConvertLeadInputSchema.parse({
      ...(body as Record<string, unknown>),
      leadId: id,
    });
    if (input.createDeal !== undefined && input.createDeal !== createDeal) {
      throw new BadRequestException("The selected conversion route does not match createDeal");
    }
    const ctx = buildUseCaseContext(req);
    const result = await this.convertLead.execute(
      {
        ...input,
        createDeal,
        canCreateContact: hasAuthorizedPermission(req, "party.customers.manage"),
      },
      ctx
    );
    return mapResultToHttp(result);
  }

  @Get()
  @RequirePermission("crm.deals.read")
  async list(@Req() req: Request, @Query("status") status?: string) {
    const result = await this.listLeads.execute(
      { status, canReadParty: hasAuthorizedPermission(req, "party.customers.read") },
      buildUseCaseContext(req)
    );
    return mapResultToHttp(result);
  }

  @Get(":id")
  @RequirePermission("crm.deals.read")
  async get(@Req() req: Request, @Param("id") id: string) {
    const result = await this.getLead.execute(
      { id, canReadParty: hasAuthorizedPermission(req, "party.customers.read") },
      buildUseCaseContext(req)
    );
    return mapResultToHttp(result);
  }
}
