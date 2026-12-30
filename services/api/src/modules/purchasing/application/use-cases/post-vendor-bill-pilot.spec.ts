import type { AccountingSettingsDto, JournalEntryDto } from "@corely/contracts";
import { ok, parseLocalDate, type TransactionContext } from "@corely/kernel";
import { expect, it } from "vitest";
import { mock, mockDeep } from "vitest-mock-extended";
import { VendorBillAggregate } from "../../domain/vendor-bill.aggregate";
import type { PurchasingSettingsAggregate } from "../../domain/settings.aggregate";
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

it("posts a legacy bill with a complimentary line and omits the zero debit", async () => {
  const dependencies = mockDeep<VendorBillDeps>();
  const tx = mock<TransactionContext>();
  dependencies.unitOfWork?.withinTransaction.mockImplementation((work) => work(tx));
  const now = new Date("2026-11-18T12:00:00Z");
  const ctx = { tenantId: "tenant", workspaceId: "workspace", userId: "accountant" };
  const draft = VendorBillAggregate.createDraft({
    id: "approved-bill",
    tenantId: ctx.tenantId,
    workspaceId: ctx.workspaceId,
    supplierPartyId: "supplier",
    billDate: parseLocalDate("2026-11-18"),
    dueDate: parseLocalDate("2026-11-30"),
    currency: "EUR",
    lineItems: [
      { id: "paid", description: "Service", quantity: 1, unitCostCents: 10_000, glAccountId: "E1" },
      {
        id: "free",
        description: "Complimentary service",
        quantity: 1,
        unitCostCents: 0,
        glAccountId: "E2",
      },
    ],
    now,
  });
  draft.approve(now, now);
  dependencies.repo.findById.mockResolvedValue(draft);
  dependencies.repo.findByIdForUpdate.mockResolvedValue(draft);
  dependencies.clock.now.mockReturnValue(now);
  dependencies.settingsRepo.findByTenant.mockResolvedValue(
    mock<PurchasingSettingsAggregate>({
      defaultAccountsPayableAccountId: "AP",
    })
  );
  dependencies.accounting.getSetupStatus.getStatus.mockResolvedValue({
    isSetup: true,
    settings: null,
  });
  const journal = { entry: mock<JournalEntryDto>({ id: "journal" }) };
  dependencies.accounting.createJournalEntry.execute.mockResolvedValue(ok(journal));
  dependencies.accounting.postJournalEntry.execute.mockResolvedValue(ok(journal));

  const result = await new PostVendorBillUseCase(dependencies).execute(
    { vendorBillId: draft.id },
    ctx
  );

  expect(result).toMatchObject({ ok: true, value: { vendorBill: { status: "POSTED" } } });
  expect(dependencies.safety?.assertClear).toHaveBeenCalledWith(
    { kind: "BILL", id: draft.id },
    { tenantId: ctx.tenantId, workspaceId: ctx.workspaceId },
    tx
  );
  expect(dependencies.accounting.createJournalEntry.execute).toHaveBeenCalledTimes(1);
  expect(dependencies.accounting.createJournalEntry.execute).toHaveBeenCalledWith(
    expect.objectContaining({
      lines: [
        { ledgerAccountId: "E1", direction: "Debit", amountCents: 10_000, currency: "EUR" },
        { ledgerAccountId: "AP", direction: "Credit", amountCents: 10_000, currency: "EUR" },
      ],
    }),
    { ...ctx, transaction: tx }
  );
});
