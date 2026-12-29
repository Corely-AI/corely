import {
  BaseUseCase,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  NotFoundError,
  err,
  ok,
  RequireTenant,
} from "@corely/kernel";
import type { GetVendorBillInput, GetVendorBillOutput } from "@corely/contracts";
import { toVendorBillDto } from "../mappers/purchasing-dto.mapper";
import { purchasingLedgerContext } from "../statutory-ledger-context";
import type { VendorBillDeps } from "./purchasing-bill.deps";

@RequireTenant()
export class GetVendorBillUseCase extends BaseUseCase<GetVendorBillInput, GetVendorBillOutput> {
  constructor(private readonly services: VendorBillDeps) {
    super({ logger: services.logger });
  }

  protected async handle(
    input: GetVendorBillInput,
    ctx: UseCaseContext
  ): Promise<Result<GetVendorBillOutput, UseCaseError>> {
    const tenantId = ctx.tenantId!;

    const vendorBill = await this.services.repo.findById(
      tenantId,
      input.vendorBillId,
      ctx.workspaceId
    );
    if (!vendorBill) {
      return err(new NotFoundError("Vendor bill not found"));
    }

    const dto = toVendorBillDto(vendorBill);
    if (ctx.workspaceId && vendorBill.workspaceId === ctx.workspaceId) {
      const submitted = await this.services.repo.findSupplierInvoiceDetails?.(
        tenantId,
        ctx.workspaceId,
        vendorBill.id,
        ctx.transaction
      );
      if (submitted && submitted.supplierPartyId === vendorBill.supplierPartyId) {
        dto.supplierInvoiceDetails = submitted;
      } else {
        dto.scheduleExceptions = await this.services.repo.findSupplierInvoiceScheduleExceptions?.(
          tenantId,
          ctx.workspaceId,
          vendorBill.id,
          ctx.transaction
        );
      }
    }
    if (vendorBill.supplierPartyId) {
      const supplier = await this.services.supplierQuery.getSupplierById(
        tenantId,
        vendorBill.supplierPartyId,
        ctx.transaction
      );
      dto.supplierName = supplier?.displayName;
    }
    const posted = ["POSTED", "PARTIALLY_PAID", "PAID"].includes(vendorBill.status);
    if (posted && vendorBill.postedJournalEntryId && vendorBill.amountScale !== 0) {
      // Tells the backoffice to offer correction by reversal. The commands re-check this.
      const ledgerCtx = await purchasingLedgerContext(ctx, this.services);
      dto.correctionByReversal = Boolean(ledgerCtx && ledgerCtx !== ctx);
    }
    return ok({ vendorBill: dto });
  }
}
