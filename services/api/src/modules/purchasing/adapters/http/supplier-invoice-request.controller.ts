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
import { SubmitSupplierInvoiceSchema, SupplierInvoiceAccessSchema } from "@corely/contracts";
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
  async send(@Req() req: ContextAwareRequest, @Param("orderId") orderId: string) {
    return this.requests.request(await this.authorize(req), orderId);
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

@Controller("public/supplier-invoice-requests")
export class PublicSupplierInvoiceRequestController {
  constructor(private readonly requests: SupplierInvoiceRequests) {}

  @Post("review")
  @Header("Cache-Control", "private, no-store")
  @Header("Referrer-Policy", "no-referrer")
  review(@Body() body: unknown) {
    const input = SupplierInvoiceAccessSchema.safeParse(body);
    if (!input.success) {
      throw new BadRequestException("This invoice request link is invalid.");
    }
    return this.requests.review(input.data.token);
  }

  @Post("submit")
  @Header("Cache-Control", "private, no-store")
  @Header("Referrer-Policy", "no-referrer")
  submit(@Body() body: unknown) {
    const input = SubmitSupplierInvoiceSchema.safeParse(body);
    if (!input.success) {
      throw new BadRequestException("Check the invoice details and try again.");
    }
    return this.requests.submit(input.data);
  }
}
