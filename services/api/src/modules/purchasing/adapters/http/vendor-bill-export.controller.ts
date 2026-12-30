import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  Param,
  Post,
  Req,
  StreamableFile,
  UseGuards,
} from "@nestjs/common";
import { PrepareVendorBillExportSchema, VendorBillExportIdSchema } from "@corely/contracts";
import { UseCaseError } from "@corely/kernel";
import { z } from "zod";
import { toHttpException } from "../../../../shared/http/usecase-error.mapper";
import {
  type ContextAwareRequest,
  toAuthenticatedWorkspaceContext,
} from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity/adapters/http/cli-session.guard";
import { RbacGuard, RequirePermission } from "../../../identity/public";
import { RequireWorkspaceCapability, WorkspaceCapabilityGuard } from "../../../platform";
import { AuthorizeWorkspaceUseCase } from "../../../workspaces/public";
import { VendorBillExportService } from "../../application/vendor-bill-export";

const commandKey = z.string().trim().min(1).max(128);

@Controller("purchasing/vendor-bill-exports")
@RequireWorkspaceCapability("purchasing.purchaseOrders")
@RequirePermission("purchasing.read", "purchasing.write")
export class VendorBillExportController {
  constructor(
    private readonly service: VendorBillExportService,
    private readonly workspaces: AuthorizeWorkspaceUseCase
  ) {}

  @Get()
  @UseGuards(AuthGuard, WorkspaceCapabilityGuard, RbacGuard)
  @Header("Cache-Control", "private, no-store")
  async recent(@Req() req: ContextAwareRequest) {
    return this.service.recent(await this.authorize(req));
  }

  @Post()
  @UseGuards(CliSessionGuard, AuthGuard, WorkspaceCapabilityGuard, RbacGuard)
  @Header("Cache-Control", "private, no-store")
  async prepare(
    @Req() req: ContextAwareRequest,
    @Body() body: unknown,
    @Headers("x-idempotency-key") key: string | undefined
  ) {
    const scope = await this.authorize(req);
    const { billIds } = PrepareVendorBillExportSchema.parse(body);
    try {
      return await this.service.prepare(scope, billIds, commandKey.parse(key));
    } catch (error) {
      throw error instanceof UseCaseError ? toHttpException(error) : error;
    }
  }

  @Post(":batchId/archive")
  @UseGuards(CliSessionGuard, AuthGuard, WorkspaceCapabilityGuard, RbacGuard)
  @Header("Cache-Control", "private, no-store")
  async download(@Req() req: ContextAwareRequest, @Param("batchId") batchId: string) {
    const scope = await this.authorize(req);
    try {
      const { filename, bytes } = await this.service.archive(
        scope,
        VendorBillExportIdSchema.parse(batchId)
      );
      return new StreamableFile(bytes, {
        type: "application/zip",
        disposition: `attachment; filename="${filename}"`,
      });
    } catch (error) {
      throw error instanceof UseCaseError ? toHttpException(error) : error;
    }
  }

  private async authorize(req: ContextAwareRequest) {
    const { tenantId, workspaceId, userId, tenantAdminRoleId } =
      toAuthenticatedWorkspaceContext(req);
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Workspace access denied");
    }
    await this.workspaces.execute({ tenantId, workspaceId, userId, tenantAdminRoleId });
    return { tenantId, workspaceId, userId };
  }
}
