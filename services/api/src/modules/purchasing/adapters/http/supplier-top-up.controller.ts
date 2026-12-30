import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from "@nestjs/common";
import {
  ConfirmVendorBillPurposeSchema,
  SupplierBillPurposeDefaultSchema,
  SupplierCreditCommandSchema,
} from "@corely/contracts";
import { UseCaseError } from "@corely/kernel";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { RbacGuard, RequirePermission } from "../../../identity/public";
import {
  EntitlementGuard,
  RequireApp,
  RequireWorkspaceCapability,
  WorkspaceCapabilityGuard,
} from "../../../platform";
import { AuthorizeWorkspaceUseCase } from "../../../workspaces/public";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../../shared/request-context";
import { toHttpException } from "../../../../shared/http/usecase-error.mapper";
import { SupplierTopUps } from "../../application/supplier-top-ups";

@Controller("purchasing")
@UseGuards(AuthGuard, WorkspaceCapabilityGuard, RbacGuard, EntitlementGuard)
@RequireWorkspaceCapability("purchasing.purchaseOrders")
@RequireApp("purchasing")
export class SupplierTopUpController {
  constructor(
    private readonly topUps: SupplierTopUps,
    private readonly workspaces: AuthorizeWorkspaceUseCase
  ) {}

  @Get("vendor-bills/:id/top-up")
  @Header("Cache-Control", "private, no-store")
  @RequirePermission("purchasing.read")
  async view(@Req() req: ContextAwareRequest, @Param("id") id: string) {
    const actor = await this.authorize(req);
    return this.call(() => this.topUps.view(actor, id));
  }

  @Put("vendor-bills/:id/purpose")
  @RequirePermission("purchasing.read", "purchasing.write")
  async confirm(@Req() req: ContextAwareRequest, @Param("id") id: string, @Body() body: unknown) {
    const actor = await this.authorize(req);
    const parsed = ConfirmVendorBillPurposeSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException("Check the supplier purpose and supporting evidence");
    }
    return this.call(() => this.topUps.confirmPurpose(actor, id, parsed.data));
  }

  @Post("vendor-bills/:id/supplier-credits")
  @RequirePermission("purchasing.read", "purchasing.write")
  async credit(@Req() req: ContextAwareRequest, @Param("id") id: string, @Body() body: unknown) {
    const actor = await this.authorize(req);
    const parsed = SupplierCreditCommandSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException("Check the supplier credit evidence");
    }
    return this.call(() => this.topUps.credit(actor, id, parsed.data));
  }

  @Put("suppliers/:id/bill-purpose")
  @RequirePermission("purchasing.read", "purchasing.write")
  async setDefault(
    @Req() req: ContextAwareRequest,
    @Param("id") id: string,
    @Body() body: unknown
  ) {
    const actor = await this.authorize(req, true);
    const parsed = SupplierBillPurposeDefaultSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException("Check the supplier bill purpose");
    }
    return this.call(() => this.topUps.setDefault(actor, id, parsed.data));
  }

  private async authorize(req: ContextAwareRequest, manage = false) {
    const { workspaceId, tenantId, userId, tenantAdminRoleId } =
      toAuthenticatedWorkspaceContext(req);
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Workspace access denied");
    }
    const workspace = await this.workspaces.execute({
      workspaceId,
      tenantId,
      userId,
      tenantAdminRoleId,
      manage,
    });
    return { workspaceId, tenantId, userId, canManage: workspace.canManage };
  }

  private async call<T>(action: () => Promise<T>) {
    try {
      return await action();
    } catch (error) {
      throw error instanceof UseCaseError ? toHttpException(error) : error;
    }
  }
}
