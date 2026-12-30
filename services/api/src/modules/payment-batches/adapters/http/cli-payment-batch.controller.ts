import {
  CliConfirmPaymentBatchSchema,
  CliPaymentBatchDetailSchema,
  CliPaymentBatchDraftSchema,
  CliPaymentBatchListSchema,
  CliPaymentBatchPreviewSchema,
  CliPaymentEvidenceResultSchema,
  CreatePaymentBatchSchema,
  PaymentBatchHistoryQuerySchema,
  PaymentBatchPreviewInputSchema,
  type PaymentBatchDetail,
} from "@corely/contracts";
import { UseCaseError, type UseCaseContext } from "@corely/kernel";
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  Inject,
  Optional,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { z } from "zod";
import { PrivateResponseInterceptor } from "../../../../shared/http/private-response.interceptor";
import { toHttpException } from "../../../../shared/http/usecase-error.mapper";
import {
  type ContextAwareRequest,
  toAuthenticatedWorkspaceContext,
} from "../../../../shared/request-context";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity/adapters/http/cli-session.guard";
import { AuthorizeWorkspaceUseCase } from "../../../workspaces/public";
import {
  CLI_PAYMENT_HANDOFF_READER,
  type CliPaymentHandoffReader,
} from "../../application/cli-payment-handoff-reader.token";
import { PaymentBatchService } from "../../application/payment-batch.service";
import { PaymentBatchChangedError } from "../../domain/payment-batch";
import { PaymentReconciliationService } from "../../reconciliation/payment-reconciliation.service";

const commandKey = z.string().trim().min(1).max(128);
function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new BadRequestException("Invalid Finance batch command input.");
  }
  return parsed.data;
}
const cliDraft = (detail: PaymentBatchDetail) =>
  CliPaymentBatchDraftSchema.parse({
    ...detail,
    backofficePath: `/finance/payment-batches/${encodeURIComponent(detail.manifest.id)}`,
  });

// Only the explicitly supported commands opt in to CLI sessions. The browser
// controller keeps the existing authentication policy and editable outcomes.
@Controller("finance/cli/payment-batches")
@UseGuards(CliSessionGuard, AuthGuard)
@UseInterceptors(PrivateResponseInterceptor)
export class CliPaymentBatchController {
  constructor(
    private readonly batches: PaymentBatchService,
    private readonly reconciliation: PaymentReconciliationService,
    private readonly workspaces: AuthorizeWorkspaceUseCase,
    @Optional()
    @Inject(CLI_PAYMENT_HANDOFF_READER)
    private readonly handoff?: CliPaymentHandoffReader
  ) {}

  @Get()
  async history(@Req() req: ContextAwareRequest, @Query() query: unknown) {
    const { cursor } = parseInput(PaymentBatchHistoryQuerySchema, query);
    return this.run(req, async (ctx) =>
      CliPaymentBatchListSchema.parse(await this.batches.history(cursor, ctx))
    );
  }

  @Get(":id")
  async get(@Req() req: ContextAwareRequest, @Param("id", ParseUUIDPipe) id: string) {
    return this.run(req, async (ctx) => {
      const [batch, settlement] = await Promise.all([
        this.batches.get(id, ctx),
        this.reconciliation.get(id, ctx),
      ]);
      if (batch.manifest.version !== settlement.version) {
        throw new PaymentBatchChangedError(
          "The batch changed. Read the current batch before continuing."
        );
      }
      const handoff = await this.handoff?.read(id, batch.manifest.version, ctx);
      const deliveredAt = handoff?.delivery.deliveredAt ?? settlement.deliveredAt;
      return CliPaymentBatchDetailSchema.parse({
        ...cliDraft(batch),
        review: handoff?.review ?? { status: "UNAVAILABLE" },
        delivery: {
          status: handoff?.delivery.status ?? (deliveredAt ? "DELIVERED" : "UNAVAILABLE"),
          deliveredAt,
        },
        latestConfirmationDate: this.reconciliation.latestConfirmationDate(),
        reconciliation: {
          lines: settlement.lines.map((line) => ({
            ...line,
            hasReversal: line.evidence.some(({ reversedAt }) => reversedAt !== null),
          })),
        },
      });
    });
  }

  @Post("preview")
  async preview(@Req() req: ContextAwareRequest, @Body() body: unknown) {
    const { sources } = parseInput(PaymentBatchPreviewInputSchema, body);
    return this.run(req, async (ctx) =>
      CliPaymentBatchPreviewSchema.parse(await this.batches.preview(sources, undefined, ctx))
    );
  }

  @Post()
  async create(
    @Req() req: ContextAwareRequest,
    @Body() body: unknown,
    @Headers("x-idempotency-key") key?: string
  ) {
    const { lines } = parseInput(CreatePaymentBatchSchema, body);
    return this.run(req, async (ctx) =>
      cliDraft(await this.batches.create(lines, parseInput(commandKey, key), ctx))
    );
  }

  @Post(":id/reconciliation/confirm")
  async confirm(
    @Req() req: ContextAwareRequest,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Headers("x-idempotency-key") key?: string
  ) {
    const input = parseInput(CliConfirmPaymentBatchSchema, body);
    return this.run(req, async (ctx) => {
      const { results } = await this.reconciliation.reconcile(
        id,
        input,
        parseInput(commandKey, key),
        ctx
      );
      return CliPaymentEvidenceResultSchema.parse({
        results: results.map(({ source, outcome, reason }) => ({
          source,
          outcome,
          reason: reason ?? null,
        })),
      });
    });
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
