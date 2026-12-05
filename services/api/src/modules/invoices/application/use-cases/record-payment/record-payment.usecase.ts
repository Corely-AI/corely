import {
  BaseUseCase,
  type AuditPort,
  type ClockPort,
  ConflictError,
  type IdGeneratorPort,
  type LoggerPort,
  NotFoundError,
  type Result,
  type UnitOfWorkPort,
  type UseCaseContext,
  type UseCaseError,
  ValidationError,
  err,
  ok,
  RequireTenant,
} from "@corely/kernel";
import {
  invoiceAmountLimit,
  InvoiceReceiptChannelSchema,
  type RecordPaymentInput,
  type RecordPaymentOutput,
} from "@corely/contracts";
import { InvoiceChangedError, type InvoiceRepoPort } from "../../ports/invoice-repository.port";
import { toInvoiceDto } from "../shared/invoice-dto.mapper";
import type { InvoiceAggregate } from "../../../domain/invoice.aggregate";
import type { InvoiceSalesLedgerPort } from "../../ports/invoice-sales-ledger.port";

type Deps = {
  logger: LoggerPort;
  invoiceRepo: InvoiceRepoPort;
  idGenerator: IdGeneratorPort;
  clock: ClockPort;
  audit: AuditPort;
  unitOfWork: UnitOfWorkPort;
  salesLedger?: Pick<InvoiceSalesLedgerPort, "postSettlement">;
};

@RequireTenant()
export class RecordPaymentUseCase extends BaseUseCase<RecordPaymentInput, RecordPaymentOutput> {
  constructor(private readonly useCaseDeps: Deps) {
    super({ logger: useCaseDeps.logger });
  }

  protected validate(input: RecordPaymentInput): RecordPaymentInput {
    if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
      throw new ValidationError(
        "amountCents must be a positive integer within the supported range"
      );
    }
    if (input.paidAt && Number.isNaN(new Date(input.paidAt).getTime())) {
      throw new ValidationError("A valid settlement date is required");
    }
    const creditReference = input.creditReference?.trim();
    if (input.creditReference !== undefined && (!creditReference || creditReference.length > 200)) {
      throw new ValidationError("A credit adjustment requires an approved credit reference");
    }
    if (
      input.receiptChannel !== undefined &&
      (creditReference || !InvoiceReceiptChannelSchema.safeParse(input.receiptChannel).success)
    ) {
      throw new ValidationError("Select a valid receipt channel for cash or bank payments.");
    }
    return { ...input, creditReference };
  }

  protected async handle(
    input: RecordPaymentInput,
    ctx: UseCaseContext
  ): Promise<Result<RecordPaymentOutput, UseCaseError>> {
    const { workspaceId, tenantId } = ctx;
    if (!workspaceId || !tenantId) {
      return err(new ValidationError("Tenant and workspace context are required"));
    }
    if (input.creditReference && !ctx.userId) {
      return err(new ValidationError("An authorized user must record a credit adjustment"));
    }

    const { invoiceRepo, unitOfWork, clock, idGenerator, audit, salesLedger } = this.useCaseDeps;
    const invoice = await invoiceRepo.findById(workspaceId, input.invoiceId);
    if (!invoice) {
      return err(new NotFoundError("Invoice not found"));
    }
    if (input.amountCents > invoiceAmountLimit(invoice.currency)) {
      return err(new ValidationError("Payment exceeds the supported currency amount."));
    }
    const replay = this.findReplay(invoice, input);
    if (replay !== null) {
      return replay;
    }

    const now = clock.now();
    const effectiveAt = input.paidAt ? new Date(input.paidAt) : now;
    const id = idGenerator.newId();
    const expectedRevision = invoice.revision;
    const payment = {
      id,
      amountCents: input.amountCents,
      paidAt: effectiveAt,
      note: input.note,
      idempotencyKey: input.idempotencyKey,
      receiptChannel: input.receiptChannel,
    };
    try {
      if (input.creditReference) {
        invoice.recordCreditAdjustment(
          {
            id,
            reference: input.creditReference,
            amountCents: input.amountCents,
            appliedAt: effectiveAt,
            note: input.note,
          },
          now
        );
      } else {
        invoice.recordPayment(payment, now);
      }
    } catch (error) {
      return err(
        new ConflictError(error instanceof Error ? error.message : "Cannot record settlement")
      );
    }

    try {
      await unitOfWork.withinTransaction(async (tx) => {
        await invoiceRepo.save(workspaceId, invoice, { expectedRevision, tx });
        await salesLedger?.postSettlement(invoice, payment, input.creditReference, now, ctx, tx);
        await audit.log(
          {
            tenantId,
            userId: ctx.userId ?? "system",
            action: input.creditReference ? "invoice.credit.applied" : "invoice.payment.recorded",
            entityType: "Invoice",
            entityId: invoice.id,
            metadata: {
              workspaceId,
              settlementId: id,
              amountCents: input.amountCents,
              currency: invoice.currency,
              effectiveAt: effectiveAt.toISOString(),
              creditReference: input.creditReference,
              receiptChannel: input.receiptChannel,
            },
          },
          tx
        );
      });
    } catch (error) {
      if (error instanceof InvoiceChangedError) {
        const current = await invoiceRepo.findById(workspaceId, input.invoiceId);
        const concurrentReplay = current && this.findReplay(current, input);
        if (concurrentReplay) {
          return concurrentReplay;
        }
      }
      throw error;
    }
    return ok({ invoice: toInvoiceDto(invoice) });
  }

  private findReplay(
    invoice: InvoiceAggregate,
    input: RecordPaymentInput
  ): Result<RecordPaymentOutput, UseCaseError> | null {
    const previous = input.creditReference
      ? invoice.credits.find(({ reference }) => reference === input.creditReference)
      : input.idempotencyKey
        ? invoice.payments.find(({ idempotencyKey }) => idempotencyKey === input.idempotencyKey)
        : undefined;

    if (!previous) {
      return null;
    }

    const previousDate = "paidAt" in previous ? previous.paidAt : previous.appliedAt;
    const sameChannel = !("paidAt" in previous) || previous.receiptChannel === input.receiptChannel;
    const sameDate = !input.paidAt || new Date(input.paidAt).getTime() === previousDate.getTime();
    if (
      previous.amountCents !== input.amountCents ||
      previous.note !== input.note ||
      !sameDate ||
      !sameChannel
    ) {
      return err(
        new ConflictError("This settlement reference was already used with different details.")
      );
    }
    return ok({ invoice: toInvoiceDto(invoice) });
  }
}
