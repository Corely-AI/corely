import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { Request } from "express";
import {
  ReorderDealSchema,
  DealBoardSignalsInputSchema,
  DealPipelineIdSchema,
  DealTableFiltersSchema,
  DEFAULT_DEAL_PIPELINE_ID,
  CreateDealInputSchema,
  UpdateDealInputSchema,
  MoveDealStageInputSchema,
  MarkDealWonInputSchema,
  MarkDealLostInputSchema,
  ListDealsInputSchema,
  GetDealInputSchema,
  LogMessageInputSchema,
} from "@corely/contracts";
import { CrmApplication } from "../../application/crm.application";
import { DealBoardService } from "../../application/services/deal-board.service";
import { DealBoardSignalsService } from "../../application/services/deal-board-signals.service";
import { DealPipelineService } from "../../application/deal-pipeline.service";
import {
  buildUseCaseContext,
  mapResultToHttp,
  resolveIdempotencyKey,
} from "../../../../shared/http/usecase-mappers";
import { AuthGuard } from "@/modules/identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity";
import {
  RbacGuard,
  RequireAnyPermission,
  RequirePermission,
  hasAuthorizedPermission,
} from "@/modules/identity/adapters/http/rbac.guard";
import { AllowSurfaces } from "@/shared/surface";

import { EntitlementGuard, RequireApp } from "../../../platform/public";

@AllowSurfaces("platform", "crm")
@Controller("crm/deals")
@UseGuards(CliSessionGuard, AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
export class DealsHttpController {
  constructor(
    private readonly app: CrmApplication,
    private readonly pipeline: DealPipelineService,
    private readonly board: DealBoardService,
    private readonly signals: DealBoardSignalsService
  ) {}

  @Post()
  @RequirePermission("crm.deals.manage", "party.customers.read")
  async create(@Body() body: unknown, @Req() req: Request) {
    const parsed = CreateDealInputSchema.parse(body);
    const input = {
      ...parsed,
      idempotencyKey: resolveIdempotencyKey(req) ?? parsed.idempotencyKey,
    };
    const ctx = buildUseCaseContext(req);
    const result = await this.app.createDeal.execute(input, ctx);
    return mapResultToHttp(result).deal;
  }

  @Patch(":id")
  @RequirePermission("crm.deals.manage")
  async update(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    const input = UpdateDealInputSchema.parse({
      ...(body as Record<string, unknown>),
      dealId: id,
    });
    if (input.partyId !== undefined && !hasAuthorizedPermission(req, "party.customers.read")) {
      throw new ForbiddenException("Selecting a customer requires party.customers.read");
    }
    const ctx = buildUseCaseContext(req);
    const result = await this.app.updateDeal.execute(input, ctx);
    return mapResultToHttp(result).deal;
  }

  @Post(":id/move-stage")
  @RequirePermission("crm.deals.manage")
  async moveStage(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    const input = MoveDealStageInputSchema.parse({
      ...(body as Record<string, unknown>),
      idempotencyKey:
        resolveIdempotencyKey(req) ?? (body as Record<string, unknown>)?.idempotencyKey,
      dealId: id,
    });
    const ctx = buildUseCaseContext(req);
    const result = await this.app.moveDealStage.execute(input, ctx);
    return mapResultToHttp(result).deal;
  }

  @Post(":id/mark-won")
  @RequirePermission("crm.deals.manage")
  async markWon(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    const input = MarkDealWonInputSchema.parse({
      ...(body as Record<string, unknown>),
      dealId: id,
    });
    const ctx = buildUseCaseContext(req);
    const result = await this.app.markDealWon.execute(input, ctx);
    return mapResultToHttp(result).deal;
  }

  @Post(":id/mark-lost")
  @RequirePermission("crm.deals.manage")
  async markLost(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    const input = MarkDealLostInputSchema.parse({
      ...(body as Record<string, unknown>),
      dealId: id,
    });
    const ctx = buildUseCaseContext(req);
    const result = await this.app.markDealLost.execute(input, ctx);
    return mapResultToHttp(result).deal;
  }

  @Get("pipeline")
  @RequireAnyPermission("crm.deals.read", "crm.deals.manage")
  getPipeline(@Req() req: Request) {
    const { tenantId } = buildUseCaseContext(req);
    if (!tenantId) {
      throw new ForbiddenException("Tenant scope required");
    }
    return this.pipeline.get(tenantId);
  }

  @Get("board-totals")
  @RequirePermission("crm.deals.read")
  getBoardTotals(@Query() query: Record<string, unknown>, @Req() req: Request) {
    const pipeline = DealPipelineIdSchema.safeParse(query.pipelineId ?? DEFAULT_DEAL_PIPELINE_ID);
    const filters = DealTableFiltersSchema.safeParse({
      q: query.q,
      status: query.status,
      stageId: query.stageId,
      ownerUserId: query.ownerUserId,
    });
    if (
      !pipeline.success ||
      !filters.success ||
      (query.groupBy !== undefined && query.groupBy !== "owner")
    ) {
      throw new BadRequestException("Invalid deal board criteria.");
    }
    const ctx = buildUseCaseContext(req);
    return query.groupBy === "owner"
      ? this.board.ownerTotals(pipeline.data, filters.data, ctx)
      : this.board.totals(pipeline.data, filters.data, ctx);
  }

  @Post(":id/reorder")
  @RequirePermission("crm.deals.manage")
  reorder(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.board.reorder(id, ReorderDealSchema.parse(body), buildUseCaseContext(req));
  }

  @Post("board-signals")
  @HttpCode(200)
  @RequirePermission("crm.deals.read")
  getBoardSignals(@Body() body: unknown, @Req() req: Request) {
    const { tenantId } = buildUseCaseContext(req);
    const input = DealBoardSignalsInputSchema.safeParse(body);
    if (!input.success) {
      throw new BadRequestException("Choose up to 100 deals from a pipeline.");
    }
    return this.signals.read(tenantId, input.data, {
      parties: hasAuthorizedPermission(req, "party.customers.read"),
      activities: hasAuthorizedPermission(req, "crm.activities.read"),
    });
  }

  @Get(":id")
  @RequirePermission("crm.deals.read")
  async get(@Param("id") id: string, @Req() req: Request) {
    const input = GetDealInputSchema.parse({ dealId: id });
    const ctx = buildUseCaseContext(req);
    const result = await this.app.getDealById.execute(input, ctx);
    return mapResultToHttp(result).deal;
  }

  @Get()
  @RequirePermission("crm.deals.read")
  async list(@Query() query: Record<string, unknown>, @Req() req: Request) {
    const input = ListDealsInputSchema.parse({
      partyId: query.partyId,
      stageId: query.stageId,
      pipelineId: query.pipelineId,
      boardOrder: query.boardOrder === "true",
      q: query.q,
      sortBy: query.sortBy,
      sortDirection: query.sortDirection,
      status: query.status,
      ownerUserId: query.ownerUserId,
      cursor: query.cursor,
      limit: query.pageSize ? Number(query.pageSize) : undefined,
    });
    const ctx = buildUseCaseContext(req);
    const result = await this.app.listDeals.execute(input, ctx);
    return mapResultToHttp(result);
  }

  @Post(":id/messages")
  @RequirePermission("crm.deals.manage", "crm.activities.manage", "crm.deals.read")
  async logMessage(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    const input = LogMessageInputSchema.parse({
      ...(body as Record<string, unknown>),
      dealId: id,
    });
    const ctx = buildUseCaseContext(req);
    const result = await this.app.logMessage.execute(input, ctx);
    return mapResultToHttp(result);
  }
}
