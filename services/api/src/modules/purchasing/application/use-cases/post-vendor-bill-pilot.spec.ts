import type { AccountingSettingsDto } from "@corely/contracts";
import { parseLocalDate } from "@corely/kernel";
import { expect, it } from "vitest";
import { mock, mockDeep } from "vitest-mock-extended";
import type { VendorBillAggregate } from "../../domain/vendor-bill.aggregate";
import type { VendorBillDeps } from "./purchasing-bill.deps";
import { PostVendorBillUseCase } from "./post-vendor-bill.usecase";

it("keeps activated pilot bills out of the legacy journal workflow", async () => {
  const dependencies = mockDeep<VendorBillDeps>();
  const bill = mock<VendorBillAggregate>({
    id: "vendor-bill",
    workspaceId: "pilot-workspace",
    status: "APPROVED",
    supplierPartyId: "supplier",
    billDate: parseLocalDate("2026-11-18"),
    currency: "VND",
  });
  dependencies.repo.findById.mockResolvedValue(bill);
  dependencies.accounting.getSetupStatus.getStatus.mockResolvedValue({
    isSetup: true,
    settings: mock<AccountingSettingsDto>({
      reportingProfile: {
        legalEntityId: "pilot-entity",
        jurisdiction: "VN",
        regime: "TT133",
        fiscalYear: 2026,
        profileVersion: "VN-TT133-2026-v1",
        confirmedBy: "accountant",
        confirmedAt: "2026-11-01T00:00:00Z",
      },
    }),
  });

  await expect(
    new PostVendorBillUseCase(dependencies).execute(
      { vendorBillId: bill.id },
      { tenantId: "pilot-tenant", workspaceId: "pilot-workspace", userId: "accountant" }
    )
  ).resolves.toMatchObject({ ok: false, error: { code: "CONFLICT" } });
  expect(dependencies.accounting.createJournalEntry.execute).not.toHaveBeenCalled();
  expect(dependencies.repo.save).not.toHaveBeenCalled();
});
