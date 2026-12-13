import {
  BaseUseCase,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  ConflictError,
  NotFoundError,
  ValidationError,
  err,
  ok,
  parseLocalDate,
  RequireTenant,
} from "@corely/kernel";
import type { UpdateVendorBillInput, UpdateVendorBillOutput } from "@corely/contracts";
import { toVendorBillDto } from "../mappers/purchasing-dto.mapper";
import type { VendorBillDeps } from "./purchasing-bill.deps";
import { assertVendorBillAmountScale, buildLineItems } from "./purchasing-bill.helpers";

@RequireTenant()
export class UpdateVendorBillUseCase extends BaseUseCase<
  UpdateVendorBillInput,
  UpdateVendorBillOutput
> {
  constructor(private readonly services: VendorBillDeps) {
    super({ logger: services.logger });
  }

  protected async handle(
    input: UpdateVendorBillInput,
    ctx: UseCaseContext
  ): Promise<Result<UpdateVendorBillOutput, UseCaseError>> {
    const tenantId = ctx.tenantId!;

    const vendorBill = await this.services.repo.findById(
      tenantId,
      input.vendorBillId,
      ctx.workspaceId
    );
    if (!vendorBill) {
      return err(new NotFoundError("Vendor bill not found"));
    }

    if (vendorBill.status !== "DRAFT") {
      return err(new ValidationError("Vendor bill is not editable unless in draft"));
    }
    const originalDraft = vendorBill.sourceFilename ? toVendorBillDto(vendorBill) : null;
    const patch = input.headerPatch;
    const pendingCurrencySelection =
      vendorBill.sourceFilename &&
      !vendorBill.currency &&
      vendorBill.workspaceId &&
      (vendorBill.lineItems.length === 0 || vendorBill.pendingWholeDongBasis);
    const confirmImportedBasis = Boolean(
      pendingCurrencySelection &&
      (patch?.currency === "VND" || (!patch?.currency && input.lineItems?.length))
    );
    const pilotImport = confirmImportedBasis
      ? await this.services.vietnamesePosting?.resolveScope(ctx, false)
      : null;
    const canApplyWholeDong = Boolean(
      pilotImport && pilotImport.workspaceId === vendorBill.workspaceId
    );
    if (vendorBill.pendingWholeDongBasis && confirmImportedBasis && !canApplyWholeDong) {
      return err(
        new ConflictError("Restore the verified pilot before assigning VND to this imported draft.")
      );
    }
    assertVendorBillAmountScale(
      input.expectedAmountScale,
      vendorBill.amountScale === 0 || canApplyWholeDong ? 0 : null,
      confirmImportedBasis && canApplyWholeDong
    );
    if (
      !vendorBill.sourceFilename &&
      patch &&
      (patch.supplierPartyId === null ||
        patch.billDate === null ||
        patch.dueDate === null ||
        patch.currency === null)
    ) {
      return err(new ValidationError("Existing bill details cannot be cleared"));
    }
    if (vendorBill.sourceFilename && patch) {
      if (patch.currency != null && !/^[A-Z]{3}$/.test(patch.currency)) {
        return err(new ValidationError("Use a three-letter currency code"));
      }
      if (
        patch.supplierPartyId &&
        !(await this.services.supplierQuery.getSupplierById(tenantId, patch.supplierPartyId))
      ) {
        return err(new ValidationError("Supplier not found"));
      }
      const supplierId =
        patch.supplierPartyId === undefined ? vendorBill.supplierPartyId : patch.supplierPartyId;
      const billNumber = patch.billNumber === undefined ? vendorBill.billNumber : patch.billNumber;
      if (supplierId && billNumber) {
        const existing = await this.services.repo.findBySupplierBillNumber(
          tenantId,
          supplierId,
          billNumber
        );
        if (existing && existing.id !== vendorBill.id) {
          return err(new ValidationError("Duplicate vendor bill"));
        }
      }
    }

    const now = this.services.clock.now();
    if (input.headerPatch) {
      vendorBill.updateHeader(
        {
          supplierPartyId: input.headerPatch.supplierPartyId,
          supplierContactPartyId: input.headerPatch.supplierContactPartyId,
          billNumber: input.headerPatch.billNumber,
          internalBillRef: input.headerPatch.internalBillRef,
          billDate: input.headerPatch.billDate
            ? parseLocalDate(input.headerPatch.billDate)
            : input.headerPatch.billDate === null
              ? null
              : undefined,
          dueDate: input.headerPatch.dueDate
            ? parseLocalDate(input.headerPatch.dueDate)
            : input.headerPatch.dueDate === null
              ? null
              : undefined,
          currency: input.headerPatch.currency,
          paymentTerms: input.headerPatch.paymentTerms,
          notes: input.headerPatch.notes,
          purchaseOrderId: input.headerPatch.purchaseOrderId,
        },
        now
      );
    }

    if (input.lineItems) {
      if (
        vendorBill.sourceFilename &&
        input.lineItems.some((line) => !Number.isInteger(line.quantity))
      ) {
        return err(new ValidationError("Use whole numbers for line quantities"));
      }
      const lineItems = buildLineItems({
        idGenerator: this.services.idGenerator,
        lineItems: input.lineItems,
      });
      vendorBill.replaceLineItems(lineItems, now);
    }

    if (canApplyWholeDong) {
      if (vendorBill.currency === "VND") {
        vendorBill.useWholeDong(now);
      } else if (
        !vendorBill.currency &&
        vendorBill.lineItems.length &&
        !vendorBill.pendingWholeDongBasis
      ) {
        vendorBill.retainPendingWholeDongBasis(now);
      }
    }

    const userId = ctx.userId;
    if (originalDraft && userId && this.services.unitOfWork) {
      await this.services.unitOfWork.withinTransaction(async (tx) => {
        await this.services.repo.save(tenantId, vendorBill, tx);
        await this.services.audit.log(
          {
            tenantId,
            userId,
            action: "purchasing.bill.original-draft-revised",
            entityType: "VendorBill",
            entityId: vendorBill.id,
            metadata: {
              workspaceId: vendorBill.workspaceId,
              before: draftRevision(originalDraft),
              after: draftRevision(toVendorBillDto(vendorBill)),
            },
          },
          tx
        );
      });
    } else {
      await this.services.repo.save(tenantId, vendorBill);
    }
    return ok({ vendorBill: toVendorBillDto(vendorBill) });
  }
}

function draftRevision(bill: ReturnType<typeof toVendorBillDto>) {
  return {
    revision: bill.updatedAt,
    supplierPartyId: bill.supplierPartyId,
    billNumber: bill.billNumber,
    billDate: bill.billDate,
    dueDate: bill.dueDate,
    currency: bill.currency,
    amountScale: bill.amountScale ?? null,
    totalCents: bill.totals.totalCents,
  };
}
