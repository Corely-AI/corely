import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import {
  CancelPaymentBatchSchema,
  CreatePaymentBatchSchema,
  PaymentBatchCandidateQuerySchema,
  PaymentBatchHistoryQuerySchema,
  PaymentBatchPreviewInputSchema,
  ReopenPaymentBatchSchema,
  UpdatePaymentBatchSchema,
} from "@corely/contracts";
import { UseCaseError, type UseCaseContext } from "@corely/kernel";
import { z } from "zod";
import { toHttpException } from "../../../../shared/http/usecase-error.mapper";
import { PrivateResponseInterceptor } from "../../../../shared/http/private-response.interceptor";
import {
  type ContextAwareRequest,
  toAuthenticatedWorkspaceContext,
} from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { AuthorizeWorkspaceUseCase } from "../../../workspaces/public";
import { PaymentBatchService } from "../../application/payment-batch.service";

const commandKey = z.string().trim().min(1).max(128);

@Controller("finance/payment-batches")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class PaymentBatchController {
  constructor(
    private readonly batches: PaymentBatchService,
    private readonly workspaces: AuthorizeWorkspaceUseCase
  ) {}

  @Get("candidates")
  async candidates(@Req() req: ContextAwareRequest, @Query() query: unknown) {
    const { source, cursor } = PaymentBatchCandidateQuerySchema.parse(query);
    return this.run(req, (ctx) => this.batches.candidates(source, cursor, ctx));
  }

  @Get()
  async history(@Req() req: ContextAwareRequest, @Query() query: unknown) {
    const { cursor } = PaymentBatchHistoryQuerySchema.parse(query);
    return this.run(req, (ctx) => this.batches.history(cursor, ctx));
  }

  @Post("preview")
  async preview(@Req() req: ContextAwareRequest, @Body() body: unknown) {
    const { sources, batchId } = PaymentBatchPreviewInputSchema.parse(body);
    return this.run(req, (ctx) => this.batches.preview(sources, batchId, ctx));
  }

  @Get(":id")
  async detail(@Req() req: ContextAwareRequest, @Param("id", ParseUUIDPipe) id: string) {
    return this.run(req, (ctx) => this.batches.get(id, ctx));
  }

  @Post()
  async create(
    @Req() req: ContextAwareRequest,
    @Body() body: unknown,
    @Headers("x-idempotency-key") key: string | undefined
  ) {
    const { lines } = CreatePaymentBatchSchema.parse(body);
    return this.run(req, (ctx) => this.batches.create(lines, commandKey.parse(key), ctx));
  }

  @Patch(":id")
  async update(
    @Req() req: ContextAwareRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Headers("x-idempotency-key") key: string | undefined
  ) {
    const { version, lines } = UpdatePaymentBatchSchema.parse(body);
    return this.run(req, (ctx) =>
      this.batches.update(id, version, lines, commandKey.parse(key), ctx)
    );
  }

  @Post(":id/reopen")
  async reopen(
    @Req() req: ContextAwareRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Headers("x-idempotency-key") key: string | undefined
  ) {
    const { version } = ReopenPaymentBatchSchema.parse(body);
    return this.run(req, (ctx) => this.batches.reopen(id, version, commandKey.parse(key), ctx));
  }

  @Post(":id/cancel")
  async cancel(
    @Req() req: ContextAwareRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Headers("x-idempotency-key") key: string | undefined
  ) {
    const input = CancelPaymentBatchSchema.parse(body);
    return this.run(req, (ctx) => this.batches.cancel(id, input, commandKey.parse(key), ctx));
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
