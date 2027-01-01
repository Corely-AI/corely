import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  ClearSpendHoldSchema,
  ExternalBillScheduleCommandSchema,
  VendorBillReviewCommandSchema,
  VendorBillReviewRouteSchema,
} from "@corely/contracts";
import { UseCaseError } from "@corely/kernel";
import { z } from "zod";
import { RbacGuard, RequirePermission } from "../../../identity/public";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { RequireWorkspaceCapability, WorkspaceCapabilityGuard } from "../../../platform";
import { AuthorizeWorkspaceUseCase } from "../../../workspaces/public";
import { toHttpException } from "../../../../shared/http/usecase-error.mapper";
import {
  type ContextAwareRequest,
  toAuthenticatedWorkspaceContext,
} from "../../../../shared/request-context";
import { VendorBillReviewService } from "../../application/vendor-bill-review";

const commandKey = z.string().trim().min(1).max(128);

@Controller("purchasing")
@UseGuards(AuthGuard, WorkspaceCapabilityGuard, RbacGuard)
@RequireWorkspaceCapability("purchasing.purchaseOrders")
export class VendorBillReviewController {
  constructor(
    private readonly service: VendorBillReviewService,
    private readonly workspaces: AuthorizeWorkspaceUseCase
  ) {}

  @Get("vendor-bill-review-route")
  @RequirePermission("purchasing.write")
  async getRoute(@Req() req: ContextAwareRequest) {
    return this.service.getRoute(await this.authorize(req, true));
  }

  @Patch("vendor-bill-review-route")
  @RequirePermission("purchasing.write")
  async setRoute(@Req() req: ContextAwareRequest, @Body() body: unknown) {
    const scope = await this.authorize(req, true);
    return this.call(() =>
      this.service.configure(scope, VendorBillReviewRouteSchema.parse(body).policyId)
    );
  }

  @Get("vendor-bills/:id/review")
  @RequirePermission("purchasing.read")
  @Header("Cache-Control", "no-store")
  async view(@Req() req: ContextAwareRequest, @Param("id") id: string) {
    const scope = await this.authorize(req);
    return this.call(() => this.service.view(scope, id));
  }

  @Get("vendor-bills/:id/spend-safety")
  @RequirePermission("purchasing.read")
  @Header("Cache-Control", "no-store")
  async safety(@Req() req: ContextAwareRequest, @Param("id") id: string) {
    const scope = await this.authorize(req);
    return this.call(() => this.service.safety(scope, id));
  }

  @Post("vendor-bills/:id/spend-safety/clear")
  @RequirePermission("purchasing.read", "purchasing.write")
  async clearSafety(
    @Req() req: ContextAwareRequest,
    @Param("id") id: string,
    @Body() body: unknown
  ) {
    const scope = await this.authorize(req);
    return this.call(() => this.service.clearSafety(scope, id, ClearSpendHoldSchema.parse(body)));
  }

  @Post("vendor-bills/:id/review")
  @RequirePermission("purchasing.read", "purchasing.write")
  async decide(
    @Req() req: ContextAwareRequest,
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("x-idempotency-key") key: string | undefined
  ) {
    const scope = await this.authorize(req);
    return this.call(() =>
      this.service.decide(
        scope,
        id,
        VendorBillReviewCommandSchema.parse(body),
        commandKey.parse(key)
      )
    );
  }

  @Post("vendor-bills/:id/external-schedule")
  @RequirePermission("purchasing.read", "purchasing.write")
  async recordSchedule(
    @Req() req: ContextAwareRequest,
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("x-idempotency-key") key: string | undefined
  ) {
    const scope = await this.authorize(req);
    return this.call(() =>
      this.service.schedule(
        scope,
        id,
        ExternalBillScheduleCommandSchema.parse(body),
        commandKey.parse(key)
      )
    );
  }

  private async authorize(req: ContextAwareRequest, manage = false) {
    const { userId, tenantId, workspaceId, tenantAdminRoleId } =
      toAuthenticatedWorkspaceContext(req);
    if (!userId || !tenantId || !workspaceId) {
      throw new ForbiddenException("Workspace access denied");
    }
    const workspace = await this.workspaces.execute({
      userId,
      tenantId,
      workspaceId,
      tenantAdminRoleId,
      manage,
    });
    return { userId, tenantId, workspaceId, canManage: workspace.canManage };
  }

  private async call<T>(action: () => Promise<T>) {
    try {
      return await action();
    } catch (error) {
      throw error instanceof UseCaseError ? toHttpException(error) : error;
    }
  }
}
