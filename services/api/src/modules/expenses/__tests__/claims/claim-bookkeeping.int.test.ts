import { randomUUID } from "node:crypto";
import { ConflictError } from "@corely/kernel";
import {
  ExpenseClaimCurrencyLockedCode,
  ExpenseClaimExportEmptyCode,
  ExpenseClaimReimbursementDuplicateCode,
  ExpenseClaimReimbursementExceedsCode,
  type ExpenseClaim,
  type ExpenseClaimDraft,
  type ExpenseClaimExport,
} from "@corely/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mock } from "vitest-mock-extended";
import type { SpendSafetyService } from "../../../spend-safety/public";
import { claimDatabase, createClaimFixture, type ClaimFixture } from "./claim-fixture";

const code = (value: string) => ({ response: { code: value } });
const status = (value: number) => ({ status: value });

describe.skipIf(!claimDatabase)("expense claim bookkeeping on PostgreSQL", () => {
  let f: ClaimFixture;
  const assertClear = vi.fn(async () => {});
  const reviewSafety = mock<SpendSafetyService>();
  beforeEach(async () => {
    assertClear.mockReset();
    f = await createClaimFixture({ assertClear }, reviewSafety);
  });
  afterEach(() => f.close());

  const approved = async (overrides: Partial<ExpenseClaimDraft> = {}, userId = "anna") =>
    f.approve(await f.submitted(userId, overrides));
  const asBea = (claim: { id: string }) => f.claims.detail(claim.id, f.ctx("bea"));
  const pay = async (
    claim: { id: string },
    amountCents: number,
    reference = `TRANSFER-${amountCents}`,
    key = randomUUID()
  ) => {
    const { version } = await asBea(claim);
    const evidence = { version, amountCents, paidOn: "2026-12-10", reference };
    return f.payments.record(claim.id, evidence, key, f.ctx("bea"));
  };
  const exportAll = (key = randomUUID()) => f.exports.create(key, f.ctx("bea"));
  /** Reopen, correct, submit and approve again. */
  const correct = async (claim: ExpenseClaim, patch: Partial<ExpenseClaimDraft>) => {
    const { version } = await asBea(claim);
    await f.payments.reopen(
      claim.id,
      { version, reason: "Wrong amount" },
      randomUUID(),
      f.ctx("bea")
    );
    const own = await f.claims.detail(claim.id, f.ctx("anna"));
    const saved = await f.claims.update(
      claim.id,
      { version: own.version, draft: { ...own.draft, ...patch } },
      randomUUID(),
      f.ctx("anna")
    );
    const again = { version: saved.version };
    return f.approve(await f.claims.submit(claim.id, again, randomUUID(), f.ctx("anna")));
  };
  const sum = (batches: ExpenseClaimExport[], kind: "claimsCents" | "reimbursementsCents") =>
    batches.flatMap(({ totals }) => totals).reduce((total, item) => total + item[kind], 0);

  it("carries a customer meal receipt through approval and full reimbursement on the same claim", async () => {
    const customerPartyId = randomUUID();
    const amountCents = 9250;
    const mealDetails = { participants: "Synthetic attendee", customerPartyId };
    f.customerReferences.add(customerPartyId);
    f.apps.add("parties");
    f.grants.set("anna", ["expenses.claims.submit", "party.customers.read"]);
    await f.configure({ requireMealParticipants: true });

    const draft = await f.createDraft("anna", {
      merchant: "Synthetic dinner venue",
      category: "MEALS_CLIENT_ENTERTAINMENT",
      purpose: "Discuss the customer's upcoming work",
      amountCents,
      mealDetails,
    });
    const attached = await f.attach(draft.id, draft.version);
    const submitted = await f.claims.submit(
      draft.id,
      { version: attached.version },
      randomUUID(),
      f.ctx("anna")
    );
    const receipt = attached.receipts[0];
    expect(submitted).toMatchObject({ id: draft.id, status: "SUBMITTED" });
    const reviewerView = await f.claims.detail(draft.id, f.ctx("rita"));
    expect(reviewerView.submissions[0]).toMatchObject({
      facts: { amountCents, currency: "EUR", mealDetails },
      receipts: [{ id: receipt.id, sha256: receipt.sha256 }],
    });

    const approvedClaim = await f.approve(submitted);
    expect(approvedClaim).toMatchObject({ id: draft.id, status: "APPROVED" });
    const ready = await asBea(approvedClaim);
    expect(ready.bookkeeping).toMatchObject({
      reimbursementState: "OPEN",
      outstandingCents: amountCents,
    });
    expect(ready.submissions[0].facts.mealDetails).toBeUndefined();
    expect(ready.receipts).toMatchObject([{ id: receipt.id, sha256: receipt.sha256 }]);

    const evidence = {
      version: ready.version,
      amountCents,
      paidOn: "2026-12-10",
      reference: "SYNTHETIC-DINNER-TRANSFER",
    };
    const key = randomUUID();
    const record = () => f.payments.record(draft.id, evidence, key, f.ctx("bea"));
    const paid = await record();
    expect(await record()).toEqual(paid);
    expect(paid).toMatchObject({
      id: draft.id,
      status: "APPROVED",
      bookkeeping: {
        reimbursementState: "PAID",
        outstandingCents: 0,
        reimbursements: [{ amountCents, reference: evidence.reference }],
      },
    });
    expect(paid.bookkeeping?.reimbursements).toHaveLength(1);
    const employeeView = await f.claims.detail(draft.id, f.ctx("anna"));
    expect(employeeView.bookkeeping?.reimbursementState).toBe("PAID");
    expect(employeeView.receipts).toMatchObject([{ id: receipt.id, sha256: receipt.sha256 }]);
    await expect(
      f.claims.detail(draft.id, f.ctx("anna", `${f.workspaceId}-alternative`))
    ).rejects.toMatchObject(status(404));
    const events = await f.events(draft.id);
    expect(events).toEqual(
      expect.arrayContaining(["expenses.claim.submitted", "expenses.claim.approved"])
    );
    expect(
      events.filter((event) => event === "expenses.claim.reimbursement-recorded")
    ).toHaveLength(1);
  });

  it("rechecks an approved claim at direct reimbursement and preserves its balance on hold", async () => {
    const claim = await approved({ amountCents: 500 });
    const key = randomUUID();
    assertClear.mockRejectedValueOnce(
      new ConflictError("Resolve the spend hold before proceeding.")
    );
    await expect(pay(claim, 500, "TRANSFER-HOLD", key)).rejects.toMatchObject(status(409));
    expect((await asBea(claim)).bookkeeping?.outstandingCents).toBe(500);
    expect(assertClear).toHaveBeenCalledWith(
      { kind: "CLAIM", id: claim.id },
      expect.objectContaining({ workspaceId: f.ctx("bea").workspaceId }),
      expect.any(Object)
    );
    await expect(pay(claim, 500, "TRANSFER-HOLD", key)).resolves.toMatchObject({
      bookkeeping: { outstandingCents: 0 },
    });
  });

  it("shows a cleared claim's reasons to bookkeeping while reserving the clearance for its reviewer", async () => {
    const claim = await approved();
    const clearance = {
      actorId: "rita",
      reason: "Synthetic confidential explanation",
      at: "2026-12-10T09:00:00.000Z",
    };
    reviewSafety.inspect
      .mockResolvedValueOnce({
        revision: "a".repeat(64),
        status: "CLEARED",
        reasons: ["POSSIBLE_DUPLICATE"],
        canClear: false,
        clearance,
      })
      .mockResolvedValueOnce({
        revision: "a".repeat(64),
        status: "CLEARED",
        reasons: ["POSSIBLE_DUPLICATE"],
        canClear: false,
        clearance,
      });
    await expect(f.reviews.safety(claim.id, f.ctx("bea"))).resolves.toMatchObject({
      reasons: ["POSSIBLE_DUPLICATE"],
      clearance: null,
    });
    await expect(f.reviews.safety(claim.id, f.ctx("rita"))).resolves.toMatchObject({ clearance });
  });

  it("keeps approved, exported, partly paid and paid apart", async () => {
    const claim = await approved({ amountCents: 10_000 });
    expect((await asBea(claim)).bookkeeping).toMatchObject({
      reimbursementState: "OPEN",
      outstandingCents: 10_000,
      exportState: "NOT_EXPORTED",
    });
    await exportAll();
    expect((await asBea(claim)).bookkeeping).toMatchObject({
      reimbursementState: "OPEN",
      exportState: "EXPORTED",
    });
    const partly = await pay(claim, 4000);
    expect(partly).toMatchObject({
      status: "APPROVED",
      bookkeeping: {
        reimbursementState: "PARTIAL",
        reimbursedCents: 4000,
        outstandingCents: 6000,
        exportState: "CHANGED",
      },
    });
    await expect(pay(claim, 6001)).rejects.toMatchObject(
      code(ExpenseClaimReimbursementExceedsCode)
    );
    const paid = await pay(claim, 6000);
    expect(paid.bookkeeping).toMatchObject({ reimbursementState: "PAID", outstandingCents: 0 });
    expect(paid.actions.canReimburse).toBe(false);

    // The employee sees the payments but not the export details.
    const own = await f.claims.detail(claim.id, f.ctx("anna"));
    expect(own.bookkeeping).toMatchObject({
      reimbursementState: "PAID",
      exportState: null,
      exports: [],
    });
    expect(await f.events(claim.id)).toContain("expenses.claim.reimbursement-recorded");
  });

  it("records a payment once and rejects the same payment entered twice", async () => {
    const claim = await approved({ amountCents: 10_000 });
    const { version } = await asBea(claim);
    const key = randomUUID();
    const evidence = { version, amountCents: 3000, paidOn: "2026-12-10", reference: "SEPA 17" };
    const record = () => f.payments.record(claim.id, evidence, key, f.ctx("bea"));
    const results = await Promise.all([record(), record()]);
    expect(results[0]).toEqual(results[1]);
    expect((await asBea(claim)).bookkeeping?.reimbursements).toHaveLength(1);
    await expect(
      f.payments.record(
        claim.id,
        { ...evidence, version: version + 1, reference: "sepa 17" },
        randomUUID(),
        f.ctx("bea")
      )
    ).rejects.toMatchObject(code(ExpenseClaimReimbursementDuplicateCode));
    await expect(
      f.payments.record(
        claim.id,
        { ...evidence, version: version + 1, paidOn: "2026-12-12" },
        randomUUID(),
        f.ctx("bea")
      )
    ).rejects.toMatchObject(status(400));
  });

  it("allows bookkeeping only on approved claims of other people", async () => {
    const submitted = await f.submitted();
    const evidence = { version: 1, amountCents: 1, paidOn: "2026-12-10", reference: "A" };
    const record = (id: string, userId: string) =>
      f.payments.record(id, evidence, randomUUID(), f.ctx(userId));
    await expect(record(submitted.id, "bea")).rejects.toMatchObject(status(404));
    await expect(record(submitted.id, "rita")).rejects.toMatchObject(status(403));
    await expect(asBea(submitted)).rejects.toMatchObject(status(404));
    await expect(f.exports.create(randomUUID(), f.ctx("anna"))).rejects.toMatchObject(status(403));
    await expect(f.exports.list({}, f.ctx("rita"))).rejects.toMatchObject(status(403));

    const own = await approved({}, "bea");
    await expect(
      f.payments.record(own.id, { ...evidence, version: own.version }, randomUUID(), f.ctx("bea"))
    ).rejects.toMatchObject(status(403));
    const { actions } = await asBea(own);
    expect([actions.canReimburse, actions.canReopen]).toEqual([false, false]);

    const list = (open?: string) =>
      f.claims.list({ view: "bookkeeping", open }, f.ctx("bea")).then(({ total }) => total);
    expect([await list(), await list("export"), await list("reimbursement")]).toEqual([1, 1, 1]);
    await exportAll();
    expect([await list(), await list("export"), await list("reimbursement")]).toEqual([1, 0, 1]);
  });

  it("exports every line once, even with concurrent and retried requests", async () => {
    const claim = await approved({ amountCents: 10_000 });
    await approved({ amountCents: 2500, currency: "USD" });
    await pay(claim, 4000);
    const key = randomUUID();
    const results = await Promise.allSettled([exportAll(key), exportAll(key), exportAll()]);
    const batches = results.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : []
    );
    expect(new Set(batches.map(({ id }) => id)).size).toBe(1);
    const [batch] = batches;
    expect(
      batch.lines.map(({ type, amountCents, currency }) => [type, amountCents, currency])
    ).toEqual([
      ["CLAIM", 10_000, "EUR"],
      ["REIMBURSEMENT", 4000, "EUR"],
      ["CLAIM", 2500, "USD"],
    ]);
    expect(batch.totals).toEqual([
      { currency: "EUR", claimsCents: 10_000, reimbursementsCents: 4000 },
      { currency: "USD", claimsCents: 2500, reimbursementsCents: 0 },
    ]);
    expect(batch.lines[0]).toMatchObject({
      approvedByName: "rita Example",
      receipts: [{ sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }],
    });
    expect(await exportAll(key)).toEqual(batch);
    await expect(exportAll()).rejects.toMatchObject(code(ExpenseClaimExportEmptyCode));
    // The bookkeeper can open the original that belongs to an exported line.
    const { claimId, receipts } = batch.lines[0];
    await expect(f.claims.receiptUrl(claimId, receipts[0].id, f.ctx("bea"))).resolves.toEqual({
      url: expect.any(String),
    });
  });

  it("exports a correction as a reversal and a new line, so totals stay right", async () => {
    const claim = await approved({ amountCents: 10_000, merchant: "Hotel A" });
    const first = await exportAll();
    const before = structuredClone(first);
    await correct(claim, { amountCents: 8000, merchant: "Hotel B" });
    const second = await exportAll();
    expect(second.number).toBe(2);
    expect(second.lines).toMatchObject([
      {
        type: "CLAIM_REVERSAL",
        amountCents: -10_000,
        merchant: "Hotel A",
        submissionNumber: 1,
        reversesLineId: first.lines[0].id,
        reversesBatchNumber: 1,
      },
      { type: "CLAIM", amountCents: 8000, merchant: "Hotel B", submissionNumber: 2 },
    ]);
    expect(sum([first, second], "claimsCents")).toBe(8000);
    expect(await f.exports.detail(first.id, f.ctx("bea"))).toEqual(before);
    expect((await asBea(claim)).bookkeeping?.exports.map(({ number }) => number)).toEqual([1, 2]);

    await correct(claim, { amountCents: 8500 });
    const third = await exportAll();
    expect(sum([first, second, third], "claimsCents")).toBe(8500);
    // Adding up the amount column of the delivered files gives the same total.
    const files = await Promise.all(
      [first, second, third].map(({ id }) => f.exports.file(id, f.ctx("bea")))
    );
    const amounts = files.flatMap(({ csv }) =>
      [...csv.matchAll(/,(-?\d+\.\d{2}),"EUR"/g)].map(([, amount]) => Number(amount))
    );
    expect(amounts).toEqual([100, -100, 80, -80, 85]);
    expect((await f.exports.list({}, f.ctx("bea"))).items.map(({ number }) => number)).toEqual([
      3, 2, 1,
    ]);
  });

  it("reverses an exported claim that ends up rejected and waits while it is corrected", async () => {
    const claim = await approved({ amountCents: 10_000 });
    const first = await exportAll();
    const { version } = await asBea(claim);
    const reason = { version, reason: "Not a business expense" };
    await f.payments.reopen(claim.id, reason, randomUUID(), f.ctx("bea"));
    await expect(exportAll()).rejects.toMatchObject(code(ExpenseClaimExportEmptyCode));
    const own = await f.claims.detail(claim.id, f.ctx("anna"));
    expect(own).toMatchObject({ status: "RETURNED", actions: { canEdit: true } });
    expect(own.history.at(-1)).toMatchObject({ action: "REOPEN", note: "Not a business expense" });
    const again = await f.claims.submit(
      claim.id,
      { version: own.version },
      randomUUID(),
      f.ctx("anna")
    );
    await f.reviews.decide(
      claim.id,
      { version: again.version, decision: "REJECT", note: "Private trip" },
      randomUUID(),
      f.ctx("rita")
    );
    const second = await exportAll();
    expect(second.lines.map(({ type }) => type)).toEqual(["CLAIM_REVERSAL"]);
    expect(sum([first, second], "claimsCents")).toBe(0);
  });

  it("voids a wrong payment with a reason and reverses it after an export", async () => {
    const claim = await approved({ amountCents: 10_000 });
    const paid = await pay(claim, 10_000);
    const entry = paid.bookkeeping!.reimbursements[0];
    const first = await exportAll();
    const voidEntry = (version: number) =>
      f.payments.void(
        claim.id,
        entry.id,
        { version, reason: "Paid to the wrong person" },
        randomUUID(),
        f.ctx("bea")
      );
    const voided = await voidEntry(paid.version);
    expect(voided.bookkeeping).toMatchObject({ reimbursementState: "OPEN", reimbursedCents: 0 });
    expect(voided.bookkeeping?.reimbursements[0].voided).toMatchObject({
      reason: "Paid to the wrong person",
      byName: "bea Example",
    });
    await expect(voidEntry(voided.version)).rejects.toMatchObject(status(409));
    await pay(claim, 10_000, "TRANSFER-2");
    const second = await exportAll();
    expect(second.lines).toMatchObject([
      { type: "REIMBURSEMENT_REVERSAL", amountCents: -10_000, reversesLineId: first.lines[1].id },
      { type: "REIMBURSEMENT", amountCents: 10_000, reference: "TRANSFER-2" },
    ]);
    expect(sum([first, second], "reimbursementsCents")).toBe(10_000);
  });

  it("describes a payment with approved facts while a correction waits for review", async () => {
    const claim = await approved({ amountCents: 10_000, merchant: "Reviewed Rail" });
    const paid = await pay(claim, 4000);
    const reason = { version: paid.version, reason: "Wrong merchant" };
    await f.payments.reopen(claim.id, reason, randomUUID(), f.ctx("bea"));
    const own = await f.claims.detail(claim.id, f.ctx("anna"));
    const saved = await f.claims.update(
      claim.id,
      { version: own.version, draft: { ...own.draft, merchant: "Unreviewed Ltd" } },
      randomUUID(),
      f.ctx("anna")
    );
    const again = await f.claims.submit(
      claim.id,
      { version: saved.version },
      randomUUID(),
      f.ctx("anna")
    );
    const reviewed = {
      submissionNumber: 1,
      merchant: "Reviewed Rail",
      approvedByName: "rita Example",
    };
    const first = await exportAll();
    expect(first.lines).toMatchObject([{ type: "REIMBURSEMENT", amountCents: 4000, ...reviewed }]);

    // The reversal repeats the line it takes back, although a newer submission is approved now.
    const { version } = await f.approve(again);
    const [entry] = paid.bookkeeping!.reimbursements;
    const wrong = { version, reason: "Paid twice" };
    await f.payments.void(claim.id, entry.id, wrong, randomUUID(), f.ctx("bea"));
    const second = await exportAll();
    expect(second.lines).toMatchObject([
      { type: "CLAIM", submissionNumber: 2, merchant: "Unreviewed Ltd" },
      { type: "REIMBURSEMENT_REVERSAL", amountCents: -4000, ...reviewed },
    ]);
  });

  it("keeps a payment on its original approved submission when the first export follows a correction", async () => {
    const original = await approved({ amountCents: 10_000, merchant: "Original Rail" });
    const paid = await pay(original, 4000);
    expect(paid.bookkeeping?.reimbursements[0].submissionNumber).toBe(1);

    await correct(paid, { merchant: "Corrected Rail" });
    const batch = await exportAll();
    expect(batch.lines).toMatchObject([
      { type: "CLAIM", submissionNumber: 2, merchant: "Corrected Rail" },
      { type: "REIMBURSEMENT", submissionNumber: 1, merchant: "Original Rail", amountCents: 4000 },
    ]);
  });

  it("shows when a correction leaves the claim below what was paid", async () => {
    const claim = await approved({ amountCents: 10_000 });
    await pay(claim, 10_000);
    await expect(correct(claim, { currency: "USD" })).rejects.toMatchObject(
      code(ExpenseClaimCurrencyLockedCode)
    );
    const own = await f.claims.detail(claim.id, f.ctx("anna"));
    const saved = await f.claims.update(
      claim.id,
      { version: own.version, draft: { ...own.draft, currency: "EUR", amountCents: 7000 } },
      randomUUID(),
      f.ctx("anna")
    );
    await f.approve(
      await f.claims.submit(claim.id, { version: saved.version }, randomUUID(), f.ctx("anna"))
    );
    expect((await asBea(claim)).bookkeeping).toMatchObject({
      reimbursementState: "EXCEEDED",
      outstandingCents: -3000,
    });
    await expect(pay(claim, 1)).rejects.toMatchObject(code(ExpenseClaimReimbursementExceedsCode));
  });

  it("rolls back a failed export and audits downloads", async () => {
    const claim = await approved();
    f.failNext("expenses.claim-export.created");
    await expect(exportAll()).rejects.toThrow("Synthetic outbox failure");
    f.failNext(null);
    expect((await asBea(claim)).bookkeeping?.exportState).toBe("NOT_EXPORTED");
    const batch = await exportAll();
    expect(batch.number).toBe(1);
    const file = await f.exports.file(batch.id, f.ctx("bea"));
    expect(file.fileName).toBe("corely-expense-claims-0001-2026-12-10.csv");
    expect(file.csv).toContain(",123.45,");
    expect(await f.audits(batch.id)).toEqual([
      "expenses.claim-export.created",
      "expenses.claim-export.downloaded",
    ]);
    await expect(f.exports.detail(batch.id, f.ctx("bea", "other"))).rejects.toMatchObject(
      status(404)
    );
    expect(await f.prisma.expense.count({ where: { tenantId: f.tenantId } })).toBe(0);
  });
});
