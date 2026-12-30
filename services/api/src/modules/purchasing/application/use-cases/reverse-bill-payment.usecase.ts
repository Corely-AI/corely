import {
  BaseUseCase,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  err,
  ok,
  RequireTenant,
} from "@corely/kernel";
import type { ReverseBillPaymentInput, ReverseBillPaymentOutput } from "@corely/contracts";
import { toVendorBillDto } from "../mappers/purchasing-dto.mapper";
import { getIdempotentResult, storeIdempotentResult } from "./idempotency";
import {
  purchasingLedgerContext,
  withPurchasingLedgerTransaction,
} from "../statutory-ledger-context";
import type { PaymentDeps } from "./purchasing-payment.deps";

/**
 * Purchasing retains the original payment and restores the bill balance in the same transaction.
 * Payments recorded through Accounting also reverse their managed journal entry.
 */
@RequireTenant()
export class ReverseBillPaymentUseCase extends BaseUseCase<
  ReverseBillPaymentInput,
  ReverseBillPaymentOutput
> {
  constructor(private readonly services: PaymentDeps) {
    super({ logger: services.logger });
  }

  protected async handle(
    input: ReverseBillPaymentInput,
    ctx: UseCaseContext
  ): Promise<Result<ReverseBillPaymentOutput, UseCaseError>> {
    const tenantId = ctx.tenantId!;
    const userId = ctx.userId;
    if (!userId) {
      return err(new ValidationError("userId is required"));
    }

    const vendorBill = await this.services.billRepo.findById(
      tenantId,
      input.vendorBillId,
      ctx.workspaceId,
      ctx.transaction
    );
    if (!vendorBill) {
      return err(new NotFoundError("Vendor bill not found"));
    }
    const actionKey = `purchasing.reverse-payment:${vendorBill.id}:${input.paymentId}`;
    const replay = {
      idempotency: this.services.idempotency,
      actionKey,
      tenantId,
      idempotencyKey: input.idempotencyKey,
    };

    const original = vendorBill.payments.find((payment) => payment.id === input.paymentId);
    if (!original) {
      return err(new NotFoundError("Bill payment not found"));
    }
    if (vendorBill.amountScale === 0) {
      return err(
        new ConflictError("Payments on whole-đồng Vietnamese pilot bills cannot be reversed here.")
      );
    }

    const external = vendorBill.allowsExternalSettlement && !original.journalEntryId;
    const ledgerCtx = external ? ctx : await purchasingLedgerContext(ctx, this.services);
    if (!ledgerCtx) {
      return err(
        new ForbiddenError("This workspace does not belong to the accounting legal entity.")
      );
    }
    if (!external && ledgerCtx === ctx) {
      return err(
        new ConflictError("Payment reversal is only available on a statutory accounting ledger.")
      );
    }

    const now = this.services.clock.now();
    const reversalDate = input.reversalDate ?? now.toISOString().slice(0, 10);
    const reason = input.reason;

    const output = await withPurchasingLedgerTransaction(
      ctx,
      ledgerCtx,
      this.services.unitOfWork,
      async (ledger, tx) => {
        if (!tx) {
          throw new Error("Payment reversals require a transaction.");
        }
        const bill = await this.services.billRepo.findByIdForUpdate(
          tenantId,
          vendorBill.id,
          ctx.workspaceId,
          tx
        );
        if (!bill) {
          throw new NotFoundError("Vendor bill not found");
        }
        const previous = await getIdempotentResult<ReverseBillPaymentOutput>({
          ...replay,
          transaction: tx,
        });
        if (previous) {
          return previous;
        }
        const payment = bill.payments.find((candidate) => candidate.id === input.paymentId);
        if (
          !payment ||
          payment.reversedAt ||
          (bill.status !== "PAID" && bill.status !== "PARTIALLY_PAID")
        ) {
          throw new ConflictError("The vendor bill changed. Reload it before reversing a payment.");
        }
        const journalEntryId = payment.journalEntryId ?? null;
        let reversalJournalEntryId: string | null = null;
        if (external) {
          if (
            !bill.allowsExternalSettlement ||
            bill.workspaceId !== ctx.workspaceId ||
            journalEntryId
          ) {
            throw new ConflictError(
              "The external payment changed. Reload the bill before correcting it."
            );
          }
        } else {
          if (!journalEntryId) {
            throw new ConflictError("The payment journal is unavailable");
          }
          const reversed = await this.services.accounting.reverseJournalEntry.execute(
            {
              entryId: journalEntryId,
              reversalDate,
              reversalMemo: `Reversal of payment for vendor bill ${bill.billNumber ?? bill.id}: ${reason}`,
            },
            ledger
          );
          if ("error" in reversed) {
            throw reversed.error;
          }
          reversalJournalEntryId = reversed.value.reversalEntry.id;
        }
        try {
          bill.reversePayment(payment.id, { reversedAt: now, reversalJournalEntryId, reason }, now);
        } catch (error) {
          throw new ValidationError((error as Error).message);
        }
        const updated = bill.payments.find((candidate) => candidate.id === payment.id)!;
        await this.services.paymentRepo.markReversed(tenantId, updated, tx);
        await this.services.billRepo.savePaymentReversal(bill, tx);
        await this.services.audit.log(
          {
            tenantId,
            userId,
            action: "purchasing.bill.payment.reversed",
            entityType: "VendorBill",
            entityId: bill.id,
            metadata: {
              paymentId: payment.id,
              journalEntryId,
              reversalEntryId: reversalJournalEntryId,
              reversalDate,
              reason,
            },
          },
          tx
        );

        const result = { vendorBill: toVendorBillDto(bill) };
        await storeIdempotentResult({
          ...replay,
          body: result,
          transaction: tx,
        });
        return result;
      },
      { atomicWithoutProfile: external }
    );
    return ok(output);
  }
}
