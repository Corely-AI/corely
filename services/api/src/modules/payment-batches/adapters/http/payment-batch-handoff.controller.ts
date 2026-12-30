import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import {
  PaymentBatchHandoffConfirmSchema,
  PaymentBatchHandoffDecisionSchema,
  PaymentBatchHandoffSettingsSchema,
} from "@corely/contracts";
import { UseCaseError } from "@corely/kernel";
import { z } from "zod";
import { toHttpException } from "../../../../shared/http/usecase-error.mapper";
import { PrivateResponseInterceptor } from "../../../../shared/http/private-response.interceptor";
import type { PaymentBatchActor } from "../../../../shared/payment-batches/payment-source";
import {
  toAuthenticatedWorkspaceContext,
  type ContextAwareRequest,
} from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { AuthorizeWorkspaceUseCase } from "../../../workspaces/public";
import { PaymentBatchHandoffService } from "../../application/payment-batch-handoff.service";

const versionQuery = z.coerce.number().int().positive();
const keySchema = z.string().trim().min(1).max(128);

@Controller("finance/payment-batch-handoff")
@UseGuards(AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class PaymentBatchHandoffController {
  constructor(
    private readonly handoff: PaymentBatchHandoffService,
    private readonly workspaces: AuthorizeWorkspaceUseCase
  ) {}

  @Get("settings")
  settings(@Req() req: ContextAwareRequest) {
    return this.run(req, async (actor) => ({ settings: await this.handoff.settings(actor) }));
  }

  @Put("settings")
  configure(@Req() req: ContextAwareRequest, @Body() body: unknown) {
    return this.run(req, (actor) =>
      this.handoff.configure(actor, PaymentBatchHandoffSettingsSchema.parse(body))
    );
  }

  @Get(":id")
  detail(
    @Req() req: ContextAwareRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("version") version?: string
  ) {
    return this.run(req, (actor) =>
      this.handoff.view(actor, id, versionQuery.optional().parse(version))
    );
  }

  @Post(":id/decision")
  decide(
    @Req() req: ContextAwareRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown
  ) {
    return this.run(req, (actor) =>
      this.handoff.decide(actor, id, PaymentBatchHandoffDecisionSchema.parse(body))
    );
  }

  @Get(":id/preview")
  preview(
    @Req() req: ContextAwareRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Query("version") version: string
  ) {
    return this.run(req, (actor) => this.handoff.preview(actor, id, versionQuery.parse(version)));
  }

  @Post(":id/send")
  send(
    @Req() req: ContextAwareRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Headers("x-idempotency-key") key: string | undefined
  ) {
    const confirmed = PaymentBatchHandoffConfirmSchema.parse(body);
    return this.run(req, (actor) =>
      this.handoff.send(
        actor,
        id,
        confirmed.version,
        confirmed.previewRevision,
        keySchema.parse(key)
      )
    );
  }

  private async run<T>(req: ContextAwareRequest, action: (actor: PaymentBatchActor) => Promise<T>) {
    const ctx = toAuthenticatedWorkspaceContext(req);
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId)
      throw new ForbiddenException("Select an authorized workspace");
    const actor = { ...ctx, tenantId, workspaceId, userId };
    await this.workspaces.execute(actor);
    try {
      return await action(actor);
    } catch (error) {
      throw error instanceof UseCaseError ? toHttpException(error) : error;
    }
  }
}
