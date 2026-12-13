import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UnsupportedMediaTypeException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import {
  UpdateInvoiceEmailSettingsSchema,
  VendorBillComparisonDraftSchema,
  VendorBillComparisonInputSchema,
} from "@corely/contracts";
import { AuthGuard } from "@/modules/identity/adapters/http/auth.guard";
import { RbacGuard, RequirePermission } from "@/modules/identity/adapters/http/rbac.guard";
import { RequireWorkspaceCapability, WorkspaceCapabilityGuard } from "../../../platform";
import { AuthorizeWorkspaceUseCase } from "../../../workspaces/public";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../../shared/request-context";
import { toHttpException } from "../../../../shared/http/usecase-error.mapper";
import { UseCaseError } from "@corely/kernel";
import { InvoiceEmailIntake } from "../../application/invoice-email-intake";
import { VendorBillSuggestionsService } from "../../application/vendor-bill-suggestions";
import { MAX_INBOUND_ATTACHMENT_BYTES } from "../../../../shared/inbound-email/receipt-attachment";

@Controller("purchasing")
@UseGuards(AuthGuard, WorkspaceCapabilityGuard, RbacGuard)
@RequireWorkspaceCapability("purchasing.purchaseOrders")
export class InvoiceEmailController {
  constructor(
    private readonly intake: InvoiceEmailIntake,
    private readonly authorizeWorkspace: AuthorizeWorkspaceUseCase,
    private readonly suggestions: VendorBillSuggestionsService
  ) {}

  @Get("invoice-email/settings")
  async getSettings(@Req() req: ContextAwareRequest) {
    const scope = await this.authorize(req, true);
    return this.intake.getSettings(scope);
  }

  @Patch("invoice-email/settings")
  async setSettings(@Req() req: ContextAwareRequest, @Body() body: unknown) {
    const { enabled } = UpdateInvoiceEmailSettingsSchema.parse(body);
    const scope = await this.authorize(req, true);
    try {
      return await this.intake.setEnabled(scope, scope.userId, enabled);
    } catch (error) {
      throw error instanceof UseCaseError ? toHttpException(error) : error;
    }
  }

  @Post("vendor-bills/import")
  @RequirePermission("purchasing.read", "purchasing.write")
  @UseInterceptors(
    FileInterceptor("file", {
      limits: { fileSize: MAX_INBOUND_ATTACHMENT_BYTES, files: 1, fields: 0 },
    })
  )
  async uploadOriginal(
    @Req() req: ContextAwareRequest,
    @UploadedFile() file: { originalname: string; mimetype: string; buffer: Buffer } | undefined
  ) {
    const scope = await this.authorize(req, false);
    if (!file) {
      throw new UnsupportedMediaTypeException("A vendor bill original is required");
    }
    try {
      return await this.intake.uploadOriginal(scope, {
        filename: file.originalname,
        contentType: file.mimetype,
        bytes: file.buffer,
      });
    } catch (error) {
      throw error instanceof UseCaseError ? toHttpException(error) : error;
    }
  }

  @Get("invoice-email/bills/:billId/original")
  @Header("Cache-Control", "no-store")
  @RequirePermission("purchasing.read")
  async getOriginal(@Req() req: ContextAwareRequest, @Param("billId") billId: string) {
    const scope = await this.authorize(req, false);
    try {
      return await this.intake.original(scope, billId);
    } catch (error) {
      throw error instanceof UseCaseError ? toHttpException(error) : error;
    }
  }

  @Post("vendor-bills/:billId/suggestions")
  @Header("Cache-Control", "no-store")
  @RequirePermission("purchasing.read", "purchasing.write")
  async extract(@Req() req: ContextAwareRequest, @Param("billId") billId: string) {
    return this.suggestions.extract(await this.authorize(req, false), billId);
  }

  @Get("vendor-bills/:billId/comparisons")
  @Header("Cache-Control", "no-store")
  @RequirePermission("purchasing.read")
  async compare(
    @Req() req: ContextAwareRequest,
    @Param("billId") billId: string,
    @Query() query: unknown
  ) {
    const { billNumber } = VendorBillComparisonInputSchema.parse(query);
    return this.suggestions.compare(await this.authorize(req, false), billId, billNumber);
  }

  @Post("vendor-bills/:billId/comparisons")
  @Header("Cache-Control", "no-store")
  @RequirePermission("purchasing.read", "purchasing.write")
  async compareDraft(
    @Req() req: ContextAwareRequest,
    @Param("billId") billId: string,
    @Body() body: unknown
  ) {
    const scope = await this.authorize(req, false);
    return this.suggestions.compare(scope, billId, VendorBillComparisonDraftSchema.parse(body));
  }

  private async authorize(req: ContextAwareRequest, manage: boolean) {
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
      manage,
    });
    return { tenantId, workspaceId, userId };
  }
}
