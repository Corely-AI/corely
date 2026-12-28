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
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  SendSupplierInvoiceRequestSchema,
  SubmitSupplierInvoiceSchema,
  SupplierInvoiceAccessSchema,
} from "@corely/contracts";
import { MAX_INBOUND_ATTACHMENT_BYTES } from "../../../../shared/inbound-email/receipt-attachment";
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
  @UseInterceptors(
    FileInterceptor("file", {
      limits: {
        fileSize: MAX_INBOUND_ATTACHMENT_BYTES,
        files: 1,
        fields: 1,
        fieldSize: 256 * 1024,
      },
    })
  )
  submit(
    @Body() body: unknown,
    @UploadedFile() file?: { originalname: string; mimetype: string; buffer: Buffer }
  ) {
    let payload: unknown = body;
    if (body && typeof body === "object" && "invoice" in body && typeof body.invoice === "string") {
      try {
        payload = JSON.parse(body.invoice);
      } catch {
        throw new BadRequestException("Check the invoice details and try again.");
      }
    }
    const input = SubmitSupplierInvoiceSchema.safeParse(payload);
    if (!input.success) {
      throw new BadRequestException("Check the invoice details and try again.");
    }
    return this.requests.submit(
      input.data,
      file && {
        filename: file.originalname,
        contentType: file.mimetype,
        bytes: file.buffer,
      }
    );
  }
}
