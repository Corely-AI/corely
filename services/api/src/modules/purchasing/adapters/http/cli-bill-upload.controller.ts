import { createHash } from "node:crypto";
import {
  BadRequestException,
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
import { VENDOR_BILL_ORIGINAL_MAX_BYTES, VendorBillUploadKeySchema } from "@corely/contracts";
import { UseCaseError } from "@corely/kernel";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity/adapters/http/cli-session.guard";
import { RbacGuard, RequirePermission } from "../../../identity/adapters/http/rbac.guard";
import { RequireWorkspaceCapability, WorkspaceCapabilityGuard } from "../../../platform";
import { TenantEntitlementService } from "../../../platform/public";
import { AuthorizeWorkspaceUseCase } from "../../../workspaces/public";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../../shared/request-context";
import { toHttpException } from "../../../../shared/http/usecase-error.mapper";
import { InvoiceEmailIntake } from "../../application/invoice-email-intake";

@Controller("purchasing/vendor-bills/cli-upload")
@UseGuards(CliSessionGuard, AuthGuard, WorkspaceCapabilityGuard, RbacGuard)
@RequireWorkspaceCapability("purchasing.purchaseOrders")
export class CliBillUploadController {
  constructor(
    private readonly intake: InvoiceEmailIntake,
    private readonly workspaceAccess: AuthorizeWorkspaceUseCase,
    private readonly entitlements: TenantEntitlementService
  ) {}

  @Post()
  @Header("Cache-Control", "private, no-store")
  @RequirePermission("purchasing.read", "purchasing.write")
  @UseInterceptors(
    FileInterceptor("file", {
      limits: { fileSize: VENDOR_BILL_ORIGINAL_MAX_BYTES, files: 1, fields: 0 },
    })
  )
  async upload(
    @Req() req: ContextAwareRequest,
    @UploadedFile() file: { originalname: string; mimetype: string; buffer: Buffer } | undefined
  ) {
    const scope = await this.scope(req);
    const key = VendorBillUploadKeySchema.safeParse(req.headers["x-idempotency-key"]);
    if (
      !file ||
      !key.success ||
      createHash("sha256").update(file.buffer).digest("hex") !== key.data
    ) {
      throw new BadRequestException("A supplier file with its matching upload key is required");
    }
    try {
      const result = await this.intake.uploadOriginal(scope, {
        filename: file.originalname,
        contentType: file.mimetype,
        bytes: file.buffer,
      });
      return { id: result.vendorBill.id };
    } catch (error) {
      throw error instanceof UseCaseError ? toHttpException(error) : error;
    }
  }

  @Get(":key")
  @Header("Cache-Control", "private, no-store")
  @RequirePermission("purchasing.read")
  async recover(@Req() req: ContextAwareRequest, @Param("key") input: string) {
    const scope = await this.scope(req);
    const key = VendorBillUploadKeySchema.safeParse(input);
    if (!key.success) {
      throw new BadRequestException("A valid supplier upload key is required");
    }
    try {
      return await this.intake.recoverUpload(scope, key.data);
    } catch (error) {
      throw error instanceof UseCaseError ? toHttpException(error) : error;
    }
  }

  private async scope(req: ContextAwareRequest) {
    const { tenantId, workspaceId, userId, tenantAdminRoleId } =
      toAuthenticatedWorkspaceContext(req);
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Workspace access denied");
    }
    await this.workspaceAccess.execute({ tenantId, workspaceId, userId, tenantAdminRoleId });
    const entitlement = await this.entitlements.getTenantEntitlement(tenantId);
    if (!entitlement.isAppEnabled("purchasing")) {
      throw new ForbiddenException("Purchasing is unavailable for this workspace");
    }
    return { tenantId, workspaceId, userId };
  }
}
