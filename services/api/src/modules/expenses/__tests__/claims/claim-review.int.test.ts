import { randomUUID } from "node:crypto";
import {
  ExpenseClaimExceptionsCode,
  ExpenseMealParticipantsRequiredCode,
  ExpenseMealCustomerUnavailableCode,
  ExpenseClaimOverLimitCode,
  ExpenseClaimReviewerCode,
  ExpenseClaimRoutingMissingCode,
  FinanceRuleOwnerEventSchema,
  FinanceRuleOwnerEventType,
  type DecideExpenseClaim,
} from "@corely/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  claimDatabase,
  claimDraft,
  claimReviewSettings,
  createClaimFixture,
  type ClaimFixture,
} from "./claim-fixture";

const code = (value: string) => ({ response: { code: value } });
const status = (value: number) => ({ status: value });

describe.skipIf(!claimDatabase)("expense claim review on PostgreSQL", () => {
  let f: ClaimFixture;
  beforeEach(async () => {
    f = await createClaimFixture();
  });
  afterEach(() => f.close());

  const expectDecisionEvents = async (
    claimId: string,
    claimEvents: string[],
    approvedVersion: number | null
  ) => {
    const rows = await f.prisma.outboxEvent.findMany({
      where: { tenantId: f.tenantId, payloadJson: { contains: claimId } },
      orderBy: { createdAt: "asc" },
    });
    expect(
      rows
        .filter(({ eventType }) => eventType !== FinanceRuleOwnerEventType)
        .map(({ eventType }) => eventType)
    ).toEqual(claimEvents);
    const ruleEvents = rows
      .filter(({ eventType }) => eventType === FinanceRuleOwnerEventType)
      .map(({ payloadJson }) => FinanceRuleOwnerEventSchema.parse(JSON.parse(payloadJson)));
    if (approvedVersion === null) {
      expect(ruleEvents).toEqual([]);
    } else {
      expect(ruleEvents).toMatchObject([
        {
          event: "APPROVED",
          workspaceId: f.workspaceId,
          actorUserId: "rita",
          source: { kind: "CLAIM", id: claimId },
          revision: String(approvedVersion),
        },
      ]);
    }
  };

  it("rechecks customer access on draft creation, update, and submission", async () => {
    const customerPartyId = randomUUID();
    f.customerReferences.add(customerPartyId);
    f.apps.add("parties");
    const meals = {
      category: "MEALS_CLIENT_ENTERTAINMENT" as const,
      missingReceiptReason: "No paper copy",
    };
    const mealDetails = { participants: "Synthetic attendee", customerPartyId };
    const forbidden = code(ExpenseMealCustomerUnavailableCode);
    await expect(f.createDraft("anna", { ...meals, mealDetails })).rejects.toMatchObject(forbidden);

    f.grants.set("anna", ["expenses.claims.submit", "party.customers.read"]);
    const draft = await f.createDraft("anna", meals);
    const update = (customer: string) =>
      f.claims.update(
        draft.id,
        {
          version: draft.version,
          draft: { ...draft.draft, mealDetails: { ...mealDetails, customerPartyId: customer } },
        },
        randomUUID(),
        f.ctx("anna")
      );
    await expect(update(randomUUID())).rejects.toMatchObject(forbidden);
    const edited = await update(customerPartyId);
    f.grants.set("anna", ["expenses.claims.submit"]);
    await expect(
      f.claims.submit(edited.id, { version: edited.version }, randomUUID(), f.ctx("anna"))
    ).rejects.toMatchObject(forbidden);
    expect(await f.claims.detail(edited.id, f.ctx("anna"))).toMatchObject({
      status: "DRAFT",
      version: edited.version,
      submissions: [],
    });
  });

  const decide = (
    claim: { id: string; version: number },
    decision: DecideExpenseClaim["decision"],
    userId = "rita",
    patch: Partial<DecideExpenseClaim> = {},
    key = randomUUID()
  ) =>
    f.reviews.decide(
      claim.id,
      {
        version: claim.version,
        decision,
        note: decision === "APPROVE" ? null : "Please add the hotel name",
        ...patch,
      },
      key,
      f.ctx(userId)
    );

  it("routes by amount and currency and keeps claims private to the assigned reviewer", async () => {
    await f.configure({
      thresholds: [
        { currency: "EUR", amountCents: 50_000, reviewerUserId: "max" },
        { currency: "EUR", amountCents: 100_000, reviewerUserId: "vera" },
      ],
    });
    const below = await f.submitted("anna", { amountCents: 49_999 });
    const exact = await f.submitted("anna", { amountCents: 50_000 });
    const high = await f.submitted("anna", { amountCents: 100_000 });
    const otherCurrency = await f.submitted("anna", { amountCents: 100_000, currency: "USD" });
    const queue = async (userId: string) =>
      (await f.claims.list({ view: "review" }, f.ctx(userId))).items.map(({ id }) => id).sort();
    expect(await queue("rita")).toEqual([below.id, otherCurrency.id].sort());
    const first = await f.claims.list({ view: "review", pageSize: 1 }, f.ctx("rita"));
    const second = await f.claims.list({ view: "review", page: 2, pageSize: 1 }, f.ctx("rita"));
    expect(first).toMatchObject({ pageSize: 1, total: 2 });
    expect(second).toMatchObject({ pageSize: 1, total: 2 });
    expect(first.items).toHaveLength(1);
    expect(second.items).toHaveLength(1);
    expect([first.items[0]?.id, second.items[0]?.id].sort()).toEqual(
      [below.id, otherCurrency.id].sort()
    );
    expect(await queue("max")).toEqual([exact.id]);
    expect(await queue("vera")).toEqual([high.id]);
    expect(exact.reviewer).toEqual({ name: "max Example", available: true });

    await expect(f.claims.detail(exact.id, f.ctx("rita"))).rejects.toMatchObject(status(404));
    await expect(decide(exact, "APPROVE", "rita")).rejects.toMatchObject(status(404));
    await expect(decide(exact, "APPROVE", "ben")).rejects.toMatchObject(status(403));
    await expect(decide(exact, "APPROVE", "root")).rejects.toMatchObject(status(403));
    expect((await decide(exact, "APPROVE", "max")).status).toBe("APPROVED");
  });

  it("routes earlier submissions on settings save without rewriting their facts", async () => {
    await f.configure();
    const submitted = await f.submitted("anna", { amountCents: 3200 });
    const scope = { tenantId: f.tenantId, workspaceId: f.workspaceId };
    const submission = submitted.submissions[0];
    const { approval: _old, ...legacy } = (await f.repo.get(scope, submitted.id))!;
    void _old;
    await f.kv.set({
      ...scope,
      moduleId: "expenses.claims",
      scope: `workspace:${scope.workspaceId}:records`,
      key: submitted.id,
      value: legacy,
    });
    expect((await f.claims.list({ view: "review" }, f.ctx("rita"))).items).toHaveLength(0);

    const settings = await f.settings.get(f.ctx("root"));
    await f.configure({
      version: settings.version,
      reviewerUserId: "max",
      alternateReviewerUserId: "rita",
    });
    const routed = await f.claims.detail(submitted.id, f.ctx("max"));
    expect(routed).toMatchObject({
      version: submitted.version + 1,
      submissions: [submission],
      reviewer: { name: "max Example", available: true },
    });
    await expect(decide(routed, "APPROVE", "max")).resolves.toMatchObject({ status: "APPROVED" });
  });

  it("applies the workspace meal rule and only shows the immutable details to the owner and reviewer", async () => {
    await f.configure({ requireMealParticipants: true });
    const draft = await f.createDraft("rita", {
      category: "MEALS_CLIENT_ENTERTAINMENT",
      missingReceiptReason: "Restaurant could not reissue the receipt",
    });
    const submit = (version: number, key = randomUUID()) =>
      f.claims.submit(draft.id, { version }, key, f.ctx("rita"));
    await expect(submit(draft.version)).rejects.toMatchObject(
      code(ExpenseMealParticipantsRequiredCode)
    );
    const edited = await f.claims.update(
      draft.id,
      {
        version: draft.version,
        draft: { ...draft.draft, mealDetails: { participants: "Synthetic attendee" } },
      },
      randomUUID(),
      f.ctx("rita")
    );
    const key = randomUUID();
    const submitted = await submit(edited.version, key);
    expect(await submit(edited.version, key)).toEqual(submitted);
    expect(submitted.reviewer?.name).toBe("max Example");
    await expect(decide(submitted, "APPROVE", "rita")).rejects.toMatchObject(status(404));
    const owner = await f.claims.detail(draft.id, f.ctx("rita"));
    expect(owner.submissions[0].facts.mealDetails?.participants).toBe("Synthetic attendee");
    const review = await f.claims.detail(draft.id, f.ctx("max"));
    expect(review.submissions[0].facts.mealDetails?.participants).toBe("Synthetic attendee");
    const approved = await decide(submitted, "APPROVE", "max", {
      acceptedExceptions: ["MISSING_RECEIPT"],
    });
    expect(approved.status).toBe("APPROVED");
    const shared = await f.claims.detail(draft.id, f.ctx("bea"));
    expect(shared.submissions[0].facts.mealDetails).toBeUndefined();
    await expect(f.claims.detail(draft.id, f.ctx("ben"))).rejects.toMatchObject(status(404));

    const otherWorkspace = `${f.workspaceId}-alternative`;
    const otherContext = f.ctx("anna", otherWorkspace);
    await f.settings.save(
      claimReviewSettings({ requireMealParticipants: false }),
      randomUUID(),
      f.ctx("root", otherWorkspace)
    );
    const optionalDraft = await f.claims.create(
      {
        draft: claimDraft({
          category: "MEALS_TEAM_EMPLOYEE",
          missingReceiptReason: "No paper copy",
        }),
      },
      randomUUID(),
      otherContext
    );
    const optional = await f.claims.submit(
      optionalDraft.id,
      { version: optionalDraft.version },
      randomUUID(),
      otherContext
    );
    expect(optional.submissions[0].facts.mealDetails).toBeUndefined();
    await expect(f.claims.detail(draft.id, f.ctx("rita", otherWorkspace))).rejects.toMatchObject(
      status(404)
    );
  });

  it("never routes a claim to its claimant", async () => {
    const own = await f.submitted("rita");
    expect(own.reviewer?.name).toBe("max Example");
    await expect(decide(own, "APPROVE", "rita")).rejects.toMatchObject(status(404));
    expect((await decide(own, "APPROVE", "max")).status).toBe("APPROVED");

    await f.configure({ alternateReviewerUserId: null });
    const blocked = await f.createDraft("rita", { missingReceiptReason: "Lost" });
    await expect(
      f.claims.submit(blocked.id, { version: 1 }, randomUUID(), f.ctx("rita"))
    ).rejects.toMatchObject(code(ExpenseClaimRoutingMissingCode));
    expect((await f.claims.detail(blocked.id, f.ctx("rita"))).status).toBe("DRAFT");
  });

  it("keeps the draft when no reviewer is configured or the reviewer lost access", async () => {
    f.grants.set("rita", []);
    const draft = await f.createDraft("anna", { missingReceiptReason: "Lost" });
    const submit = () =>
      f.claims.submit(draft.id, { version: draft.version }, randomUUID(), f.ctx("anna"));
    await expect(submit()).rejects.toMatchObject(code(ExpenseClaimRoutingMissingCode));
    expect(await f.settings.get(f.ctx("root"))).toMatchObject({ unavailableReviewerIds: ["rita"] });

    f.grants.set("rita", ["expenses.claims.review"]);
    const submitted = await submit();
    f.grants.set("rita", []);
    const waiting = await f.claims.detail(submitted.id, f.ctx("anna"));
    expect(waiting.reviewer).toEqual({ name: "rita Example", available: false });
    await expect(decide(submitted, "APPROVE")).rejects.toMatchObject(status(403));
    // The employee can take it back and send it to the newly configured reviewer.
    await f.configure({ reviewerUserId: "max", alternateReviewerUserId: null });
    const recalled = await f.claims.recall(
      submitted.id,
      { version: submitted.version },
      randomUUID(),
      f.ctx("anna")
    );
    const again = await f.claims.submit(
      submitted.id,
      { version: recalled.version },
      randomUUID(),
      f.ctx("anna")
    );
    expect(again.reviewer).toEqual({ name: "max Example", available: true });
  });

  it("returns a claim with a reason and keeps every submission after a correction", async () => {
    const first = await f.submitted("anna", { amountCents: 9000 });
    await expect(decide(first, "RETURN", "rita", { note: "  " })).rejects.toThrow(
      "Explain the decision"
    );
    const returned = await decide(first, "RETURN");
    expect(returned).toMatchObject({ status: "RETURNED", reviewer: null, draft: null });
    const own = await f.claims.detail(first.id, f.ctx("anna"));
    expect(own.actions).toMatchObject({ canEdit: true, canSubmit: true, canRecall: false });
    const edited = await f.claims.update(
      first.id,
      { version: own.version, draft: { ...own.draft, amountCents: 8000 } },
      randomUUID(),
      f.ctx("anna")
    );
    // The correction stays private until it is submitted.
    const reviewerView = await f.claims.detail(first.id, f.ctx("rita"));
    expect(reviewerView.draft).toBeNull();
    expect(reviewerView.submissions.at(-1)?.facts.amountCents).toBe(9000);

    const second = await f.claims.submit(
      first.id,
      { version: edited.version },
      randomUUID(),
      f.ctx("anna")
    );
    const approved = await decide(second, "APPROVE", "rita", { note: "Thank you" });
    expect(approved.submissions.map(({ facts }) => facts.amountCents)).toEqual([9000, 8000]);
    expect(approved.history.map(({ action, note }) => [action, note])).toEqual([
      ["SUBMIT", null],
      ["RETURN", "Please add the hotel name"],
      ["SUBMIT", null],
      ["APPROVE", "Thank you"],
    ]);
    expect(approved.history.at(-1)?.actorName).toBe("rita Example");
    await expectDecisionEvents(
      first.id,
      [
        "expenses.claim.submitted",
        "expenses.claim.returned",
        "expenses.claim.submitted",
        "expenses.claim.approved",
      ],
      approved.version
    );
  });

  it("makes missing receipts and limits visible and accepted on purpose", async () => {
    await f.configure({ limits: [{ currency: "EUR", amountCents: 10_000 }] });
    const draft = await f.createDraft("anna", {
      amountCents: 10_001,
      missingReceiptReason: "The machine was broken",
    });
    const submit = (version: number) =>
      f.claims.submit(draft.id, { version }, randomUUID(), f.ctx("anna"));
    await expect(submit(draft.version)).rejects.toMatchObject(code(ExpenseClaimOverLimitCode));
    const explained = await f.claims.update(
      draft.id,
      {
        version: draft.version,
        draft: { ...draft.draft, overLimitReason: "Last room near the fair" },
      },
      randomUUID(),
      f.ctx("anna")
    );
    const submitted = await submit(explained.version);
    expect(submitted.submissions[0].exceptions).toEqual([
      { code: "MISSING_RECEIPT", reason: "The machine was broken", limitCents: null },
      { code: "OVER_LIMIT", reason: "Last room near the fair", limitCents: 10_000 },
    ]);
    await expect(
      decide(submitted, "APPROVE", "rita", { acceptedExceptions: ["OVER_LIMIT"] })
    ).rejects.toMatchObject(code(ExpenseClaimExceptionsCode));
    const approved = await decide(submitted, "APPROVE", "rita", {
      acceptedExceptions: ["MISSING_RECEIPT", "OVER_LIMIT"],
    });
    expect(approved.history.at(-1)?.acceptedExceptions).toEqual(["MISSING_RECEIPT", "OVER_LIMIT"]);

    const atLimit = await f.submitted("anna", { amountCents: 10_000 });
    expect(atLimit.submissions[0].exceptions).toEqual([]);
  });

  it("applies one of two concurrent decisions and replays a retried one", async () => {
    const claim = await f.submitted();
    const key = randomUUID();
    const results = await Promise.allSettled([
      decide(claim, "APPROVE", "rita", {}, key),
      decide(claim, "REJECT"),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.find((result) => result.status === "rejected")).toMatchObject({
      reason: status(409),
    });
    const winner = results.find((result) => result.status === "fulfilled");
    const approved = winner?.value.status === "APPROVED";
    await expectDecisionEvents(
      claim.id,
      [
        "expenses.claim.submitted",
        approved ? "expenses.claim.approved" : "expenses.claim.rejected",
      ],
      approved ? winner.value.version : null
    );

    const other = await f.submitted();
    const first = await decide(other, "APPROVE", "rita", {}, key + "b");
    expect(await decide(other, "APPROVE", "rita", {}, key + "b")).toEqual(first);
    await expect(decide(other, "REJECT", "rita", {}, key + "b")).rejects.toMatchObject(status(409));
    await expectDecisionEvents(
      other.id,
      ["expenses.claim.submitted", "expenses.claim.approved"],
      first.version
    );
    expect(await f.audits(other.id)).toContain("expenses.claim.approved");
  });

  it("rejects a decision on a claim that was taken back or already decided", async () => {
    const claim = await f.submitted();
    await f.claims.recall(claim.id, { version: claim.version }, randomUUID(), f.ctx("anna"));
    await expect(decide(claim, "APPROVE")).rejects.toMatchObject(status(404));

    const rejected = await decide(await f.submitted(), "REJECT");
    expect(rejected.actions.canDecide).toBe(false);
    await expect(decide(rejected, "APPROVE")).rejects.toMatchObject(status(409));
    await expect(
      f.claims.submit(rejected.id, { version: rejected.version }, randomUUID(), f.ctx("anna"))
    ).rejects.toMatchObject(status(409));
  });

  it("rolls the decision back when its event cannot be stored", async () => {
    const claim = await f.submitted();
    f.failNext("expenses.claim.approved");
    await expect(decide(claim, "APPROVE")).rejects.toThrow("Synthetic outbox failure");
    expect((await f.claims.detail(claim.id, f.ctx("rita"))).status).toBe("SUBMITTED");
    expect(await f.audits(claim.id)).not.toContain("expenses.claim.approved");
    await expectDecisionEvents(claim.id, ["expenses.claim.submitted"], null);
  });

  it("records a claim decision only", async () => {
    const before = await f.prisma.expense.count();
    await decide(await f.submitted(), "APPROVE");
    expect(await f.prisma.expense.count()).toBe(before);
    expect(await f.prisma.workflowInstance.count({ where: { tenantId: f.tenantId } })).toBe(0);
  });

  it("protects the settings and keeps unchanged routes", async () => {
    await expect(f.settings.get(f.ctx("rita"))).rejects.toMatchObject(status(403));
    const current = await f.settings.get(f.ctx("root"));
    const policies = () => f.prisma.workflowDefinition.count({ where: { tenantId: f.tenantId } });
    const count = await policies();
    const key = randomUUID();
    const input = claimReviewSettings({
      version: current.version,
      limits: [{ currency: "EUR", amountCents: 5000 }],
    });
    const saved = await f.settings.save(input, key, f.ctx("root"));
    expect(await f.settings.save(input, key, f.ctx("root"))).toEqual(saved);
    expect(saved.version).toBe(current.version + 1);
    expect(await policies()).toBe(count);
    await expect(f.settings.save(input, randomUUID(), f.ctx("root"))).rejects.toMatchObject(
      status(409)
    );
    await expect(
      f.settings.save(
        claimReviewSettings({ version: saved.version, reviewerUserId: "ben" }),
        randomUUID(),
        f.ctx("root")
      )
    ).rejects.toMatchObject(code(ExpenseClaimReviewerCode));
    expect((await f.claims.options(f.ctx("anna"))).limits).toEqual(input.limits);
    // Routes are changed in the claim settings only, not through the generic approval API.
    expect(await f.policies.listPolicies(f.tenantId)).toEqual([]);
  });
});
