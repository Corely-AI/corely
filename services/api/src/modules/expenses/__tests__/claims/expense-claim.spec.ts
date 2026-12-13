import { ExpenseClaimDraftSchema, MAX_EXPENSE_CLAIM_RECEIPTS } from "@corely/contracts";
import { describe, expect, it } from "vitest";
import {
  addReceipt,
  findReceipt,
  recallClaim,
  removeReceipt,
  submitClaim,
  updateDraft,
  withdrawClaim,
  type ExpenseClaimRecord,
} from "../../domain/claims/expense-claim";

const NOW = "2026-12-10T09:00:00.000Z";
const receipt = (index: number) => ({
  id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  name: `receipt-${index}.png`,
  mediaType: "image/png",
  size: 10,
  sha256: String(index).padStart(64, "0"),
  addedAt: NOW,
});
const draft = (patch: object = {}) =>
  ExpenseClaimDraftSchema.parse({
    merchant: "Deutsche Bahn",
    expenseDate: "2026-12-09",
    amountCents: 12345,
    currency: "EUR",
    category: "travel",
    purpose: "Customer visit",
    paidPersonally: true,
    ...patch,
  });
const claim = (patch: Partial<ExpenseClaimRecord> = {}): ExpenseClaimRecord => ({
  id: "claim",
  claimantUserId: "anna",
  staffId: "staff-anna",
  employeeName: "Anna Example",
  status: "DRAFT",
  version: 1,
  draft: draft(),
  receipts: [receipt(1)],
  submissions: [],
  history: [],
  approval: null,
  reimbursements: [],
  exportedLines: [],
  createdAt: NOW,
  updatedAt: NOW,
  ...patch,
});
const route = {
  allocationLabels: [],
  approval: { policyId: "policy", reviewerUserId: "rita" },
  limitCents: null,
};
const rule = (code: string) => expect.objectContaining({ code });

describe("expense claim rules", () => {
  it("freezes each submission and numbers corrections", () => {
    const first = submitClaim(claim(), route, NOW);
    const corrected = updateDraft(recallClaim(first, NOW), draft({ amountCents: 500 }), NOW);
    const second = submitClaim(corrected, route, NOW);
    expect(second.submissions.map(({ number, facts }) => [number, facts.amountCents])).toEqual([
      [1, 12345],
      [2, 500],
    ]);
    expect(second.history.map(({ action }) => action)).toEqual(["SUBMIT", "RECALL", "SUBMIT"]);
    expect(second.version).toBe(5);
  });

  it("needs a receipt or a reason, and drops the reason once a receipt exists", () => {
    const missing = claim({ receipts: [] });
    expect(() => submitClaim(missing, route, NOW)).toThrow(rule("receipt_required"));
    const reason = draft({ missingReceiptReason: "The machine printed none" });
    const explained = submitClaim({ ...missing, draft: reason }, route, NOW);
    expect(explained.submissions[0].facts.missingReceiptReason).toBe("The machine printed none");
    const attached = submitClaim(claim({ draft: reason }), route, NOW);
    expect(attached.submissions[0].facts.missingReceiptReason).toBeNull();
  });

  it("accepts today in the earliest time zone and refuses later dates", () => {
    const late = "2026-12-10T11:00:00.000Z";
    const tomorrow = claim({ draft: draft({ expenseDate: "2026-12-11" }) });
    expect(submitClaim(tomorrow, route, late).status).toBe("SUBMITTED");
    expect(() => submitClaim(tomorrow, route, NOW)).toThrow(rule("future_date"));
  });

  it("refuses incomplete facts and expenses the company paid", () => {
    for (const patch of [{ amountCents: null }, { purpose: "  " }, { paidPersonally: false }]) {
      expect(() => submitClaim(claim({ draft: draft(patch) }), route, NOW)).toThrow();
    }
    expect(() => draft({ currency: "ZZZ" })).toThrow();
    expect(() => draft({ amountCents: 1.5 })).toThrow();
    // Whole dong and three-digit dinar amounts are integers in their own minor unit.
    expect(draft({ currency: "VND", amountCents: 250000 }).amountCents).toBe(250000);
    expect(draft({ currency: "KWD", amountCents: 1234 }).amountCents).toBe(1234);
  });

  it("limits receipts, refuses repeats and keeps submitted ones readable", () => {
    const full = Array.from({ length: MAX_EXPENSE_CLAIM_RECEIPTS }, (_, index) => receipt(index));
    expect(() => addReceipt(claim({ receipts: full }), receipt(9), NOW)).toThrow(
      rule("receipt_limit")
    );
    expect(() => addReceipt(claim(), receipt(1), NOW)).toThrow(rule("receipt_duplicate"));
    const removed = removeReceipt(
      recallClaim(submitClaim(claim(), route, NOW), NOW),
      receipt(1).id,
      NOW
    );
    expect(removed.receipts).toEqual([]);
    expect(findReceipt(removed, receipt(1).id, false)?.name).toBe("receipt-1.png");
    // A receipt that was never submitted is not visible outside the working copy.
    const working = addReceipt(removed, receipt(2), NOW);
    expect(findReceipt(working, receipt(2).id, false)).toBeNull();
    expect(findReceipt(working, receipt(2).id, true)?.name).toBe("receipt-2.png");
  });

  it("changes nothing after submission or withdrawal", () => {
    const submitted = submitClaim(claim(), route, NOW);
    expect(() => updateDraft(submitted, draft(), NOW)).toThrow(rule("not_editable"));
    expect(() => withdrawClaim(submitted, NOW)).toThrow(rule("not_withdrawable"));
    const withdrawn = withdrawClaim(claim(), NOW);
    expect(() => submitClaim(withdrawn, route, NOW)).toThrow(rule("not_editable"));
    expect(() => recallClaim(withdrawn, NOW)).toThrow(rule("not_recallable"));
  });
});
