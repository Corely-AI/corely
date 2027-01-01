import {
  PaymentBatchSourceSchema,
  PaymentEvidenceDownloadSchema,
  ReconcilePaymentBatchSchema,
} from "@corely/contracts";
import { UseCaseError, type UseCaseContext } from "@corely/kernel";
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { z } from "zod";
import { PrivateResponseInterceptor } from "../../../shared/http/private-response.interceptor";
import { toHttpException } from "../../../shared/http/usecase-error.mapper";
import {
  type ContextAwareRequest,
  toAuthenticatedWorkspaceContext,
} from "../../../shared/request-context";
import { AuthGuard } from "../../identity/adapters/http/auth.guard";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { PaymentReconciliationService } from "./payment-reconciliation.service";

const commandKey = z.string().trim().min(1).max(128);
const paymentKey = z.string().min(1).max(150);
const fileKey = z.string().min(1).max(200);

@Controller("finance/payment-batches/:id/reconciliation")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class PaymentReconciliationController {
  constructor(
    private readonly service: PaymentReconciliationService,
    private readonly workspaces: AuthorizeWorkspaceUseCase
  ) {}

  @Get()
  async detail(@Req() req: ContextAwareRequest, @Param("id", ParseUUIDPipe) id: string) {
    return this.run(req, (ctx) => this.service.get(id, ctx));
  }

  @Get(":kind/:sourceId/evidence/:paymentId/files/:fileId")
  @Header("Cache-Control", "no-store")
  async downloadEvidence(
    @Req() req: ContextAwareRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("kind") kind: string,
    @Param("sourceId") sourceId: string,
    @Param("paymentId") paymentId: string,
    @Param("fileId") fileId: string
  ) {
    const source = PaymentBatchSourceSchema.parse({ kind, id: sourceId });
    return this.run(req, async (ctx) =>
      PaymentEvidenceDownloadSchema.parse(
        await this.service.downloadEvidence(
          id,
          source,
          paymentKey.parse(paymentId),
          fileKey.parse(fileId),
          ctx
        )
      )
    );
  }

  @Post()
  async reconcile(
    @Req() req: ContextAwareRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Headers("x-idempotency-key") key: string | undefined
  ) {
    const input = ReconcilePaymentBatchSchema.parse(body);
    return this.run(req, (ctx) => this.service.reconcile(id, input, commandKey.parse(key), ctx));
  }

  private async run<T>(req: ContextAwareRequest, action: (ctx: UseCaseContext) => Promise<T>) {
    const ctx = toAuthenticatedWorkspaceContext(req);
    const { tenantId, workspaceId, userId, tenantAdminRoleId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Workspace access denied");
    }
    await this.workspaces.execute({ tenantId, workspaceId, userId, tenantAdminRoleId });
    try {
      return await action(ctx);
    } catch (error) {
      throw error instanceof UseCaseError ? toHttpException(error) : error;
    }
  }
}
