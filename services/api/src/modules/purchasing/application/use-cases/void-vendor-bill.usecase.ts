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
import type { VendorBillAggregate } from "../../domain/vendor-bill.aggregate";
import { toVendorBillDto } from "../mappers/purchasing-dto.mapper";
import {
  purchasingLedgerContext,
  withPurchasingLedgerTransaction,
} from "../statutory-ledger-context";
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
    if (!ctx.userId) {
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

    const posted = ["POSTED", "PARTIALLY_PAID", "PAID"].includes(vendorBill.status);
    if (posted && vendorBill.postedJournalEntryId) {
      const corrected = await this.voidByReversal(vendorBill, input, ctx);
      if (corrected) {
        return corrected;
      }
    }

    const now = this.services.clock.now();
    try {
      vendorBill.void(now, now);
    } catch (error) {
      return err(new ValidationError((error as Error).message));
    }
    await this.services.repo.save(tenantId, vendorBill);

    await this.services.audit.log({
      tenantId,
      userId: ctx.userId,
      action: "purchasing.bill.voided",
      entityType: "VendorBill",
      entityId: vendorBill.id,
    });

    return ok({ vendorBill: toVendorBillDto(vendorBill) });
  }

  /**
   * Purchasing-owned correction for a posted bill on a statutory ledger whose payments (if any)
   * have all been reversed (see ReverseBillPaymentUseCase): reverses the
   * source-managed bill journal and voids the bill in one transaction. Returns null when the
   * tenant has no statutory ledger, so the existing rule (posted bills cannot be voided) applies.
   */
  private async voidByReversal(
    vendorBill: VendorBillAggregate,
    input: VoidVendorBillInput,
    ctx: UseCaseContext
  ): Promise<Result<VoidVendorBillOutput, UseCaseError> | null> {
    const ledgerCtx = await purchasingLedgerContext(ctx, this.services);
    if (!ledgerCtx) {
      return err(
        new ForbiddenError("This workspace does not belong to the accounting legal entity.")
      );
    }
    if (ledgerCtx === ctx) {
      return null;
    }
    if (!input.reason) {
      return err(new ValidationError("Enter the correction reason to reverse this posted bill."));
    }
    const tenantId = ctx.tenantId!;
    const userId = ctx.userId!;
    const now = this.services.clock.now();
    const reversalDate = input.reversalDate ?? now.toISOString().slice(0, 10);
    const reason = input.reason;

    const output = await withPurchasingLedgerTransaction(
      ctx,
      ledgerCtx,
      this.services.unitOfWork,
      async (ledger, tx) => {
        const bill = await this.services.repo.findById(
          tenantId,
          vendorBill.id,
          ctx.workspaceId,
          tx
        );
        const journalEntryId = bill?.postedJournalEntryId;
        if (bill?.hasActivePayments()) {
          throw new ConflictError("Reverse the bill's payments before correcting the bill.");
        }
        if (!bill || bill.status !== "POSTED" || !journalEntryId) {
          throw new ConflictError("The vendor bill changed. Reload it before correcting it.");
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
        try {
          bill.voidPostedByReversal(now, now);
        } catch (error) {
          throw new ValidationError((error as Error).message);
        }
        await this.services.repo.save(tenantId, bill, tx);
        await this.services.audit.log(
          {
            tenantId,
            userId,
            action: "purchasing.bill.voided",
            entityType: "VendorBill",
            entityId: bill.id,
            metadata: {
              journalEntryId,
              reversalEntryId: reversed.value.reversalEntry.id,
              reversalDate,
              reason,
            },
          },
          tx
        );
        return { vendorBill: toVendorBillDto(bill) };
      }
    );
    return ok(output);
  }
}
