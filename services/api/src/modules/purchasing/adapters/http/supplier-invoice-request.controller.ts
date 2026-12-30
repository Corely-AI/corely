import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Param,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { SendSupplierInvoiceRequestSchema } from "@corely/contracts";
import { AuthGuard } from "@/modules/identity/adapters/http/auth.guard";
import { RbacGuard, RequirePermission } from "@/modules/identity/adapters/http/rbac.guard";
import { RequireWorkspaceCapability, WorkspaceCapabilityGuard } from "../../../platform";
import { AuthorizeWorkspaceUseCase } from "../../../workspaces/public";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../../shared/request-context";
import { SupplierInvoiceRequests } from "../../application/supplier-invoice-requests";

@Controller("purchasing/purchase-orders/:orderId/invoice-request")
@UseGuards(AuthGuard, WorkspaceCapabilityGuard, RbacGuard)
@RequireWorkspaceCapability("purchasing.purchaseOrders")
export class ManageSupplierInvoiceRequestController {
  constructor(
    private readonly requests: SupplierInvoiceRequests,
    private readonly authorizeWorkspace: AuthorizeWorkspaceUseCase
  ) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  @RequirePermission("purchasing.read")
  async status(@Req() req: ContextAwareRequest, @Param("orderId") orderId: string) {
    return this.requests.status(await this.authorize(req), orderId);
  }

  @Post()
  @Header("Cache-Control", "private, no-store")
  @RequirePermission("purchasing.write")
  async sendLegacy(
    @Req() req: ContextAwareRequest,
    @Param("orderId") orderId: string,
    @Body() body: unknown
  ) {
    const buyer = await this.authorize(req);
    if (body && (typeof body !== "object" || Array.isArray(body) || Object.keys(body).length > 0)) {
      throw new BadRequestException(
        "Use the invoice request form to confirm the recipient and email."
      );
    }
    return this.requests.request(buyer, orderId);
  }

  @Post("send")
  @Header("Cache-Control", "private, no-store")
  @RequirePermission("purchasing.write")
  async send(
    @Req() req: ContextAwareRequest,
    @Param("orderId") orderId: string,
    @Body() body: unknown
  ) {
    const buyer = await this.authorize(req);
    const input = SendSupplierInvoiceRequestSchema.safeParse(body);
    if (!input.success) {
      throw new BadRequestException("Check the invoice request email and try again.");
    }
    return this.requests.request(buyer, orderId, input.data);
  }

  private async authorize(req: ContextAwareRequest) {
    const { tenantId, workspaceId, userId, tenantAdminRoleId } =
      toAuthenticatedWorkspaceContext(req);
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Workspace access denied");
    }
    await this.authorizeWorkspace.execute({
      tenantId,
      workspaceId,
      userId,
      tenantAdminRoleId,
      manage: false,
    });
    return { tenantId, workspaceId, userId };
  }
}
