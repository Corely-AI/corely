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
import type { VoidVendorBillInput, VoidVendorBillOutput } from "@corely/contracts";
import { toVendorBillDto } from "../mappers/purchasing-dto.mapper";
import {
  purchasingLedgerContext,
  withPurchasingLedgerTransaction,
} from "../statutory-ledger-context";
import { getIdempotentResult, storeIdempotentResult } from "./idempotency";
import type { VendorBillDeps } from "./purchasing-bill.deps";

@RequireTenant()
export class VoidVendorBillUseCase extends BaseUseCase<VoidVendorBillInput, VoidVendorBillOutput> {
  constructor(private readonly services: VendorBillDeps) {
    super({ logger: services.logger });
  }

  protected async handle(
    input: VoidVendorBillInput,
    ctx: UseCaseContext
  ): Promise<Result<VoidVendorBillOutput, UseCaseError>> {
    const tenantId = ctx.tenantId!;
    const userId = ctx.userId;
    if (!userId) {
      return err(new ValidationError("userId is required"));
    }

    const vendorBill = await this.services.repo.findById(
      tenantId,
      input.vendorBillId,
      ctx.workspaceId
    );
    if (!vendorBill) {
      return err(new NotFoundError("Vendor bill not found"));
    }
    const ledgerCtx = vendorBill.postedJournalEntryId
      ? await purchasingLedgerContext(ctx, this.services)
      : ctx;
    if (!ledgerCtx) {
      return err(
        new ForbiddenError("This workspace does not belong to the accounting legal entity.")
      );
    }
    const replay = {
      idempotency: this.services.idempotency,
      actionKey: `purchasing.void-bill:${vendorBill.id}`,
      tenantId,
      idempotencyKey: input.idempotencyKey,
    };

    const output = await withPurchasingLedgerTransaction(
      ctx,
      ledgerCtx,
      this.services.unitOfWork,
      async (ledger, tx) => {
        const bill = tx
          ? await this.services.repo.findByIdForUpdate(tenantId, vendorBill.id, ctx.workspaceId, tx)
          : vendorBill;
        if (!bill) {
          throw new NotFoundError("Vendor bill not found");
        }
        const previous = await getIdempotentResult<VoidVendorBillOutput>({
          ...replay,
          transaction: tx,
        });
        if (previous) {
          return previous;
        }
        if (bill.status === "VOID") {
          return { vendorBill: toVendorBillDto(bill) };
        }

        const now = this.services.clock.now();
        const journalEntryId = bill.postedJournalEntryId;
        let metadata: Record<string, string> | undefined;
        if (ledgerCtx !== ctx && journalEntryId) {
          if (bill.hasActivePayments()) {
            throw new ConflictError("Reverse the bill's payments before correcting the bill.");
          }
          if (bill.status !== "POSTED") {
            throw new ConflictError("The vendor bill changed. Reload it before correcting it.");
          }
          const reason = input.reason;
          if (!reason) {
            throw new ValidationError("Enter the correction reason to reverse this posted bill.");
          }
          const reversalDate = input.reversalDate ?? now.toISOString().slice(0, 10);
          for (const payment of bill.payments) {
            if (!payment.journalEntryId && payment.reversedAt && !payment.reversalJournalEntryId) {
              continue;
            }
            const source = await this.services.ledger.findSourceEntry(
              tenantId,
              "BillPayment",
              payment.id,
              tx
            );
            if (!source?.reversal || source.reversal.id !== payment.reversalJournalEntryId) {
              throw new ConflictError("The payment reversal journal is unavailable.");
            }
            if (reversalDate < source.reversal.postingDate) {
              throw new ValidationError(
                "The bill correction date cannot precede a payment reversal date."
              );
            }
          }
          const reversed = await this.services.accounting.reverseJournalEntry.execute(
            {
              entryId: journalEntryId,
              reversalDate,
              reversalMemo: `Correction of vendor bill ${bill.billNumber ?? bill.id}: ${reason}`,
            },
            ledger
          );
          if ("error" in reversed) {
            throw reversed.error;
          }
          bill.voidPostedByReversal(now, now);
          metadata = {
            journalEntryId,
            reversalEntryId: reversed.value.reversalEntry.id,
            reversalDate,
            reason,
          };
        } else {
          try {
            bill.void(now, now);
          } catch (error) {
            throw new ValidationError((error as Error).message);
          }
        }

        await this.services.repo.save(tenantId, bill, tx);
        await this.services.audit.log(
          {
            tenantId,
            userId,
            action: "purchasing.bill.voided",
            entityType: "VendorBill",
            entityId: bill.id,
            metadata,
          },
          tx
        );
        const result = { vendorBill: toVendorBillDto(bill) };
        await storeIdempotentResult({ ...replay, body: result, transaction: tx });
        return result;
      },
      { atomicWithoutProfile: true }
    );
    return ok(output);
  }
}
