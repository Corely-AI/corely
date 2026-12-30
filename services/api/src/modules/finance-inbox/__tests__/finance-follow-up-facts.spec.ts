import type {
  FinanceFollowUpSettings,
  FinanceRegisterRecord,
  PaymentReconciliationLine,
} from "@corely/contracts";
import { describe, expect, it, vi } from "vitest";
import { mock } from "vitest-mock-extended";
import type { PaymentBatchService } from "../../payment-batches/public";
import type { PaymentReconciliationService } from "../../payment-batches/public/reconciliation";
import type { SupplierTopUps } from "../../purchasing/public";
import { FinanceFollowUpFacts } from "../application/finance-follow-up-facts";
import type { ListFinanceInbox } from "../application/list-finance-inbox";

vi.mock("../../payment-batches/public", () => ({
  PaymentBatchService: class PaymentBatchService {},
}));
vi.mock("../../payment-batches/public/reconciliation", () => ({
  PaymentReconciliationService: class PaymentReconciliationService {},
}));
vi.mock("../../purchasing/public", () => ({ SupplierTopUps: class SupplierTopUps {} }));
vi.mock("../application/list-finance-inbox", () => ({
  ListFinanceInbox: class ListFinanceInbox {},
}));

const rule = { offsetDays: 2, recipientRole: null, recipientUserId: null };
const settings: FinanceFollowUpSettings = {
  version: 1,
  active: true,
  timeZone: "Pacific/Auckland",
  quietHours: null,
  rules: { REVIEW: rule, PAYMENT: rule, CREDIT: rule },
  channels: ["IN_APP"],
  maximumAttempts: 2,
  repeatAfterHours: 24,
};

describe("Current owner facts for finance follow-ups", () => {
  it("uses the same paid top-up credit follow-up in the standalone view and payment batch", async () => {
    const inbox = mock<ListFinanceInbox>();
    const batches = mock<PaymentBatchService>();
    const reconciliation = mock<PaymentReconciliationService>();
    const topUps = mock<SupplierTopUps>();
    const facts = new FinanceFollowUpFacts(inbox, batches, reconciliation, topUps);
    const ctx = { tenantId: "tenant", workspaceId: "workspace", userId: "operator" };
    const batchId = "00000000-0000-4000-8000-000000000057";
    const source = { kind: "BILL" as const, id: "synthetic-bill" };
    type BatchView = Awaited<ReturnType<PaymentBatchService["get"]>>;
    batches.get.mockResolvedValue({
      manifest: mock<BatchView["manifest"]>({ version: 2, createdAt: "2026-03-07T21:00:00.000Z" }),
      lines: [mock<BatchView["lines"][number]>({ source, dueDate: "2026-03-09" })],
    });
    const initial = mock<PaymentReconciliationLine>({
      source,
      revision: "existing",
      canConfirm: true,
      documentRef: "Synthetic evidence",
      outstandingMinor: 7500,
      settledMinor: 5000,
    });
    const record = mock<FinanceRegisterRecord>({
      id: source.id,
      source: "VENDOR_BILL",
      label: initial.documentRef,
      reviewStatus: "PENDING",
      register: mock<FinanceRegisterRecord["register"]>({
        receivedAt: "2026-03-07T21:00:00.000Z",
        reviewSubmittedAt: "2026-03-12T21:00:00.000Z",
        dueDate: "2026-03-09",
      }),
    });
    inbox.register.mockResolvedValue({
      items: [record],
      sources: mock<Awaited<ReturnType<ListFinanceInbox["register"]>>["sources"]>(),
      nextCursor: null,
      pageTotals: [],
    });
    topUps.financeCreditFollowUp.mockResolvedValue({
      active: true,
      anchor: "2026-03-07",
      revision: "credit-owner",
    });
    const view = {
      batchId,
      version: 2,
      cancelled: false,
      cancellationReason: null,
      evidenceDocumentsAvailable: false,
      deliveredAt: null,
      lines: [initial],
    };
    reconciliation.getForFinanceFollowUp.mockResolvedValue(view);
    const page = await facts.page(ctx, settings, undefined, batchId);
    expect(
      page.facts.map(({ reference, active, dueOn }) => [reference.purpose, active, dueOn])
    ).toEqual([
      ["PAYMENT", true, "2026-03-11"],
      ["CREDIT", true, "2026-03-09"],
    ]);
    const standalone = await facts.page(ctx, settings);
    expect(standalone.facts.find(({ reference }) => reference.purpose === "REVIEW")).toMatchObject({
      active: true,
      dueOn: "2026-03-15",
    });
    expect(standalone.facts.find(({ reference }) => reference.purpose === "CREDIT")).toEqual(
      page.facts[1]
    );

    topUps.financeCreditFollowUp.mockResolvedValue({
      active: false,
      anchor: "2026-03-07",
      revision: "credit-matched",
    });
    reconciliation.getForFinanceFollowUp.mockResolvedValue({
      ...view,
      lines: [{ ...initial, canConfirm: false, outstandingMinor: 0, revision: "settled" }],
    });
    const settled = await facts.page(ctx, settings, undefined, batchId);
    expect(settled.facts.every(({ active }) => !active)).toBe(true);
    expect(settled.facts[0].revision).not.toBe(page.facts[0].revision);

    reconciliation.getForFinanceFollowUp.mockResolvedValue({ ...view, cancelled: true });
    expect(
      (await facts.page(ctx, settings, undefined, batchId)).facts.every(({ active }) => !active)
    ).toBe(true);
  });
});
