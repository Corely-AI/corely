import { PaymentBatchLineSchema } from "@corely/contracts";
import { describe, expect, it } from "vitest";
import { mock } from "vitest-mock-extended";
import type { GetWorkspacePermissionsUseCase } from "../../identity/public";
import type { TenantEntitlementService } from "../../platform/public";
import type { WorkspaceExperienceResolverService } from "../../platform/public/workspace-experience";
import type {
  SupplierNameQuery,
  SupplierQueryPort,
} from "../application/ports/supplier-query.port";
import type { VendorBillRepositoryPort } from "../application/ports/vendor-bill-repository.port";
import { VendorBillPaymentSource } from "../application/vendor-bill-payment-source";
import type { VendorBillAggregate } from "../domain/vendor-bill.aggregate";

describe("payment batch supplier bill candidates", () => {
  it("loads the page of supplier names once and excludes malformed currencies", async () => {
    const actor = { tenantId: "tenant-1", workspaceId: "workspace-1", userId: "operator" };
    const bills = mock<Pick<VendorBillRepositoryPort, "list" | "findById" | "findByIdForUpdate">>();
    const suppliers = mock<Pick<SupplierQueryPort, "getSupplierById"> & SupplierNameQuery>();
    const record = (id: string, currency: string) =>
      mock<VendorBillAggregate>({
        id,
        currency,
        amountScale: null,
        status: "APPROVED",
        supplierPartyId: "supplier-1",
        dueDate: null,
        totals: mock<VendorBillAggregate["totals"]>({ dueCents: 5000 }),
      });
    bills.list.mockResolvedValue({
      items: [record("bad", "EU"), record("lowercase", "eur"), record("valid", "EUR")],
      nextCursor: null,
    });
    suppliers.getSupplierNames.mockResolvedValue(new Map([["supplier-1", "Synthetic supplier"]]));
    const reader = new VendorBillPaymentSource(
      bills,
      suppliers,
      mock<GetWorkspacePermissionsUseCase>(),
      mock<TenantEntitlementService>(),
      mock<WorkspaceExperienceResolverService>()
    );
    const result = await reader.list(actor);
    expect(suppliers.getSupplierNames).toHaveBeenCalledTimes(1);
    expect(suppliers.getSupplierNames).toHaveBeenCalledWith(actor.tenantId, ["supplier-1"]);
    expect(suppliers.getSupplierById).not.toHaveBeenCalled();
    for (const invalid of result.lines.slice(0, 2)) {
      expect(invalid).toMatchObject({ currency: null, scale: null, issue: "INVALID_CURRENCY" });
      expect(
        PaymentBatchLineSchema.safeParse({
          ...invalid,
          documentRef: invalid.source.id,
          revision: null,
          state: "INELIGIBLE",
          holdReason: invalid.issue,
          spendReasons: [],
        }).success
      ).toBe(true);
    }
    expect(result.lines.at(-1)).toMatchObject({ currency: "EUR", scale: 2, issue: null });
  });
});
