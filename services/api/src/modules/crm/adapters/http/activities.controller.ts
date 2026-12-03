import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { Request } from "express";
import {
  CreateActivityInputSchema,
  UpdateActivityInputSchema,
  CompleteActivityInputSchema,
  ListActivitiesInputSchema,
  GetTimelineInputSchema,
} from "@corely/contracts";
import { CrmApplication } from "../../application/crm.application";
import { CrmNotesService } from "../../application/services/crm-notes.service";
import {
  buildUseCaseContext,
  mapResultToHttp,
  resolveIdempotencyKey,
} from "../../../../shared/http/usecase-mappers";
import { AuthGuard } from "@/modules/identity/adapters/http/auth.guard";
import {
  RbacGuard,
  RequirePermission,
  hasAuthorizedPermission,
} from "@/modules/identity/adapters/http/rbac.guard";
import { AllowSurfaces } from "@/shared/surface";

import { EntitlementGuard, RequireApp } from "../../../platform/public";

@AllowSurfaces("platform", "crm")
@Controller("crm/activities")
@UseGuards(AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
export class ActivitiesHttpController {
  constructor(
    private readonly app: CrmApplication,
    private readonly notes: CrmNotesService
  ) {}

  @Post()
  @RequirePermission("crm.activities.manage")
  async create(@Body() body: unknown, @Req() req: Request) {
    const parsed = CreateActivityInputSchema.parse(body);
    const input = {
      ...parsed,
      idempotencyKey: resolveIdempotencyKey(req) ?? parsed.idempotencyKey,
    };
    if ((input.dealId || input.leadId) && !hasAuthorizedPermission(req, "crm.deals.read")) {
      throw new ForbiddenException("Selecting a deal or lead requires crm.deals.read");
    }
    if (input.partyId && !hasAuthorizedPermission(req, "party.customers.read")) {
      throw new ForbiddenException("Selecting a customer requires party.customers.read");
    }
    const ctx = buildUseCaseContext(req);
    const result = await this.app.createActivity.execute(input, ctx);
    return mapResultToHttp(result).activity;
  }

  @Patch(":id")
  @RequirePermission("crm.activities.manage")
  async update(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    const input = UpdateActivityInputSchema.parse({
      ...(body as Record<string, unknown>),
      activityId: id,
    });
    const ctx = buildUseCaseContext(req);
    await this.notes.assertActivityAccess(
      id,
      {
        deals: hasAuthorizedPermission(req, "crm.deals.read"),
        parties: hasAuthorizedPermission(req, "party.customers.read"),
      },
      ctx
    );
    const result = await this.app.updateActivity.execute(input, ctx);
    return mapResultToHttp(result).activity;
  }

  @Post(":id/complete")
  @RequirePermission("crm.activities.manage")
  async complete(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    const input = CompleteActivityInputSchema.parse({
      ...(body as Record<string, unknown>),
      activityId: id,
    });
    const ctx = buildUseCaseContext(req);
    await this.notes.assertActivityAccess(
      id,
      {
        deals: hasAuthorizedPermission(req, "crm.deals.read"),
        parties: hasAuthorizedPermission(req, "party.customers.read"),
      },
      ctx
    );
    const result = await this.app.completeActivity.execute(input, ctx);
    return mapResultToHttp(result).activity;
  }

  @Get()
  @RequirePermission("crm.activities.read")
  async list(@Query() query: Record<string, unknown>, @Req() req: Request) {
    const input = ListActivitiesInputSchema.parse({
      partyId: query.partyId,
      dealId: query.dealId,
      leadId: query.leadId,
      type: query.type,
      status: query.status,
      channelKey: query.channelKey,
      direction: query.direction,
      communicationStatus: query.communicationStatus,
      activityDateFrom: query.activityDateFrom,
      activityDateTo: query.activityDateTo,
      assignedToUserId: query.assignedToUserId,
      cursor: query.cursor,
      limit: query.pageSize ? Number(query.pageSize) : undefined,
    });
    if ((input.dealId || input.leadId) && !hasAuthorizedPermission(req, "crm.deals.read")) {
      throw new ForbiddenException("Selecting a deal or lead requires crm.deals.read");
    }
    if (input.partyId && !hasAuthorizedPermission(req, "party.customers.read")) {
      throw new ForbiddenException("Selecting a customer requires party.customers.read");
    }
    const ctx = buildUseCaseContext(req);
    const result = await this.app.listActivities.execute(input, ctx);
    return mapResultToHttp(result);
  }
}

@AllowSurfaces("platform", "crm")
@Controller("crm/timeline")
@UseGuards(AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
export class TimelineHttpController {
  constructor(private readonly app: CrmApplication) {}

  @Get(":entityType/:entityId")
  @RequirePermission("crm.activities.read")
  async getTimeline(
    @Param("entityType") entityType: string,
    @Param("entityId") entityId: string,
    @Query() query: Record<string, unknown>,
    @Req() req: Request
  ) {
    const input = GetTimelineInputSchema.parse({
      entityType,
      entityId,
      filter: query.filter,
      includeRelatedDeals: hasAuthorizedPermission(req, "crm.deals.read"),
      includePartyRecords: hasAuthorizedPermission(req, "party.customers.read"),
      cursor: query.cursor,
      limit: query.pageSize ? Number(query.pageSize) : undefined,
    });
    const permission = input.entityType === "party" ? "party.customers.read" : "crm.deals.read";
    if (!hasAuthorizedPermission(req, permission)) {
      throw new ForbiddenException("Reading this timeline requires access to its linked record");
    }
    const ctx = buildUseCaseContext(req);
    const result = await this.app.getTimeline.execute(input, ctx);
    return mapResultToHttp(result);
  }
}
