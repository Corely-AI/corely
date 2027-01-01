import { randomUUID } from "node:crypto";
import {
  ExpenseClaimAllocationCode,
  ExpenseClaimReceiptRequiredCode,
  ExpenseClaimSchema,
} from "@corely/contracts";
import { isRestrictedDocumentId } from "@corely/domain";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  claimDatabase,
  claimDraft,
  createClaimFixture,
  pngBytes,
  type ClaimFixture,
} from "./claim-fixture";

describe.skipIf(!claimDatabase)(
  "employee expense claims in disposable PostgreSQL",
  { timeout: 30_000 },
  () => {
    let f: ClaimFixture;
    beforeAll(async () => {
      f = await createClaimFixture();
    });
    afterAll(() => f?.close());

    it("captures a draft, keeps the original receipt and freezes the submission", async () => {
      const draft = await f.createDraft();
      expect(draft).toMatchObject({ status: "DRAFT", version: 1, employeeName: "anna Example" });
      const withReceipt = await f.attach(draft.id, draft.version);
      const submitted = await f.claims.submit(
        draft.id,
        { version: withReceipt.version },
        randomUUID(),
        f.ctx("anna")
      );
      expect(() => ExpenseClaimSchema.parse(submitted)).not.toThrow();
      expect(submitted.status).toBe("SUBMITTED");
      expect(submitted.submissions).toHaveLength(1);
      expect(submitted.submissions[0]).toMatchObject({
        number: 1,
        facts: { merchant: "Deutsche Bahn", amountCents: 12345, currency: "EUR" },
        receipts: [{ id: withReceipt.receipts[0].id }],
      });
      expect(await f.events(draft.id)).toEqual(["expenses.claim.submitted"]);
      expect(await f.audits(draft.id)).toEqual([
        "expenses.claim.created",
        "expenses.claim.receipt-added",
        "expenses.claim.submitted",
      ]);
      // A claim is not a business expense: nothing reaches Expenses, tax or the ledger.
      expect(await f.prisma.expense.count({ where: { tenantId: f.workspaceId } })).toBe(0);
    });

    it("corrects a recalled claim without rewriting what was submitted", async () => {
      const submitted = await f.submitted();
      await expect(
        f.claims.update(
          submitted.id,
          { version: submitted.version, draft: claimDraft({ amountCents: 1 }) },
          randomUUID(),
          f.ctx("anna")
        )
      ).rejects.toMatchObject({ status: 409 });

      const recalled = await f.claims.recall(
        submitted.id,
        { version: submitted.version },
        randomUUID(),
        f.ctx("anna")
      );
      expect(recalled.status).toBe("DRAFT");
      const removed = await f.claims.removeReceipt(
        submitted.id,
        recalled.receipts[0].id,
        { version: recalled.version },
        randomUUID(),
        f.ctx("anna")
      );
      const replaced = await f.attach(submitted.id, removed.version);
      const updated = await f.claims.update(
        submitted.id,
        { version: replaced.version, draft: claimDraft({ amountCents: 9900 }) },
        randomUUID(),
        f.ctx("anna")
      );
      const again = await f.claims.submit(
        submitted.id,
        { version: updated.version },
        randomUUID(),
        f.ctx("anna")
      );
      expect(again.submissions.map(({ facts }) => facts.amountCents)).toEqual([12345, 9900]);
      expect(again.submissions[0]).toEqual(submitted.submissions[0]);
      expect(again.history.map(({ action }) => action)).toEqual(["SUBMIT", "RECALL", "SUBMIT"]);
      // The receipt of the first submission stays readable after it left the working copy.
      const original = submitted.receipts[0].id;
      await expect(f.claims.receiptUrl(submitted.id, original, f.ctx("rita"))).resolves.toEqual({
        url: expect.any(String),
      });
    });

    it("validates facts, personal payment, receipts and dates before submission", async () => {
      const submit = async (overrides: Parameters<typeof claimDraft>[0]) => {
        const draft = await f.createDraft("anna", overrides);
        return f.claims.submit(draft.id, { version: draft.version }, randomUUID(), f.ctx("anna"));
      };
      await expect(submit({})).rejects.toMatchObject({
        response: { code: ExpenseClaimReceiptRequiredCode },
      });
      await expect(
        submit({ paidPersonally: false, missingReceiptReason: "Lost" })
      ).rejects.toMatchObject({ issues: [{ path: ["paidPersonally"] }] });
      await expect(
        submit({ amountCents: null, missingReceiptReason: "Lost" })
      ).rejects.toMatchObject({ issues: [{ path: ["amountCents"] }] });
      await expect(
        submit({ expenseDate: "2026-12-12", missingReceiptReason: "Lost" })
      ).rejects.toMatchObject({ status: 400 });
      await expect(submit({ missingReceiptReason: "Machine was broken" })).resolves.toMatchObject({
        status: "SUBMITTED",
        submissions: [{ facts: { missingReceiptReason: "Machine was broken" } }],
      });
      for (const draft of [
        { currency: "EURO" },
        { currency: "ZZZ" },
        { amountCents: 10.5 },
        { amountCents: -1 },
        { expenseDate: "2026-02-30" },
        { iban: "DE00" },
      ]) {
        await expect(
          f.claims.create({ draft: { ...claimDraft(), ...draft } }, randomUUID(), f.ctx("anna"))
        ).rejects.toThrow();
      }
      // One VND minor unit is one đồng, so the integer is stored unchanged.
      await expect(
        submit({ currency: "vnd", amountCents: 250000, missingReceiptReason: "Street vendor" })
      ).resolves.toMatchObject({
        submissions: [{ facts: { currency: "VND", amountCents: 250000 } }],
      });
    });

    it("accepts genuine receipt files only, once each and up to five", async () => {
      const draft = await f.createDraft();
      const add = (bytes: Buffer, version: number, mediaType = "image/png") =>
        f.claims.addReceipt(
          draft.id,
          { version, name: "r", mediaType, base64: bytes.toString("base64") },
          randomUUID(),
          f.ctx("anna")
        );
      await expect(add(Buffer.from("<script>"), 1)).rejects.toMatchObject({ status: 400 });
      await expect(add(pngBytes(), 1, "application/pdf")).rejects.toMatchObject({ status: 400 });
      let current = await add(pngBytes("same"), 1);
      await expect(add(pngBytes("same"), current.version)).rejects.toMatchObject({ status: 409 });
      for (let index = 0; index < 4; index += 1) {
        current = await add(pngBytes(`file-${index}`), current.version);
      }
      await expect(add(pngBytes("sixth"), current.version)).rejects.toMatchObject({ status: 400 });
    });

    it("leaves no staged receipt after an invalid command or a rolled back attachment", async () => {
      const draft = await f.createDraft();
      const objectCount = f.storage.objects.size;
      const body = {
        version: draft.version,
        name: "private-receipt.png",
        mediaType: "image/png",
        base64: pngBytes(randomUUID()).toString("base64"),
      };
      const add = (key?: string) => f.claims.addReceipt(draft.id, body, key, f.ctx("anna"));
      await expect(add()).rejects.toMatchObject({ status: 400 });
      expect(f.storage.objects.size).toBe(objectCount);

      const replay = vi.spyOn(f.repo, "saveReplay").mockRejectedValueOnce(new Error("Rollback"));
      const key = randomUUID();
      try {
        await expect(add(key)).rejects.toThrow("Rollback");
        expect(f.storage.objects.size).toBe(objectCount);
        expect((await f.claims.detail(draft.id, f.ctx("anna"))).receipts).toHaveLength(0);
        await expect(add(key)).resolves.toMatchObject({ version: draft.version + 1 });
        expect(f.storage.objects.size).toBe(objectCount + 1);
      } finally {
        replay.mockRestore();
      }
    });

    it("protects claims and receipts by ownership, permission, workspace and app", async () => {
      const draft = await f.createDraft();
      const attached = await f.attach(draft.id, draft.version);
      const receiptId = attached.receipts[0].id;
      // Drafts are private, even from reviewers.
      for (const user of ["ben", "rita"]) {
        await expect(f.claims.detail(draft.id, f.ctx(user))).rejects.toMatchObject({ status: 404 });
        await expect(f.claims.receiptUrl(draft.id, receiptId, f.ctx(user))).rejects.toMatchObject({
          status: 404,
        });
      }
      const submitted = await f.claims.submit(
        draft.id,
        { version: attached.version },
        randomUUID(),
        f.ctx("anna")
      );
      await expect(f.claims.detail(draft.id, f.ctx("ben"))).rejects.toMatchObject({ status: 404 });
      await expect(f.claims.detail(draft.id, f.ctx("outsider"))).rejects.toMatchObject({
        status: 403,
      });
      await expect(f.claims.detail(draft.id, f.ctx("rita", "other"))).rejects.toMatchObject({
        status: 404,
      });
      await expect(f.claims.detail(draft.id, f.ctx("rita"))).resolves.toMatchObject({
        draft: null,
        isOwn: false,
        actions: { canEdit: false, canSubmit: false, canRecall: false, canWithdraw: false },
      });
      await expect(
        f.claims.recall(draft.id, { version: submitted.version }, randomUUID(), f.ctx("rita"))
      ).rejects.toMatchObject({ status: 404 });

      // The private document is not reachable through the generic Documents paths.
      const document = await f.prisma.document.findFirstOrThrow({
        where: { tenantId: f.tenantId, id: { contains: receiptId } },
      });
      expect(isRestrictedDocumentId(document.id)).toBe(true);

      f.apps.delete("people");
      await expect(f.claims.detail(draft.id, f.ctx("anna"))).rejects.toMatchObject({ status: 403 });
      f.apps.add("people");
    });

    it("hides unsubmitted corrections from reviewers and own claims from the review list", async () => {
      const submitted = await f.submitted("ben", { merchant: "Visible shop" });
      const own = await f.submitted("rita", { merchant: "Rita's own claim" });
      const page = await f.claims.list({ view: "review" }, f.ctx("rita"));
      expect(page.items.map(({ id }) => id)).toContain(submitted.id);
      expect(page.items.map(({ id }) => id)).not.toContain(own.id);
      await expect(f.claims.list({ view: "review" }, f.ctx("ben"))).rejects.toMatchObject({
        status: 403,
      });
      const mine = await f.claims.list({ view: "own", status: "SUBMITTED" }, f.ctx("ben"));
      expect(mine).toMatchObject({ total: 1, access: { canSubmit: true, canReview: false } });

      const recalled = await f.claims.recall(
        submitted.id,
        { version: submitted.version },
        randomUUID(),
        f.ctx("ben")
      );
      expect(recalled.status).toBe("DRAFT");
      const after = await f.claims.list({ view: "review" }, f.ctx("rita"));
      expect(after.items.map(({ id }) => id)).not.toContain(submitted.id);
    });

    it("validates cost allocations against the active workspace and keeps their labels", async () => {
      const base = {
        tenantId: f.workspaceId,
        code: "cc",
        appliesTo: ["expense"],
        requiredFor: ["expense"],
        allowMultiple: false,
        isActive: true,
        sortOrder: 0,
        description: null,
        createdAt: "",
        updatedAt: "",
      };
      f.dimensionTypes.push({ ...base, id: "type-a", name: "Cost centre" } as never);
      f.dimensionValues.push(
        { ...base, id: "value-a", typeId: "type-a", name: "Sales" } as never,
        { ...base, tenantId: "other", id: "value-b", typeId: "type-a", name: "Foreign" } as never
      );
      try {
        await expect(
          f.createDraft("anna", { allocation: [{ typeId: "type-a", valueIds: ["value-b"] }] })
        ).rejects.toMatchObject({ response: { code: ExpenseClaimAllocationCode } });
        await expect(f.submitted()).rejects.toMatchObject({
          response: { code: ExpenseClaimAllocationCode },
        });
        await expect(
          f.submitted("anna", { allocation: [{ typeId: "type-a", valueIds: ["value-a"] }] })
        ).resolves.toMatchObject({
          submissions: [{ allocationLabels: [{ type: "Cost centre", values: ["Sales"] }] }],
        });
        // Employees read the choices here because the settings API is closed to them.
        await expect(f.claims.options(f.ctx("anna"))).resolves.toEqual({
          allocations: [
            {
              typeId: "type-a",
              name: "Cost centre",
              required: true,
              allowMultiple: false,
              values: [{ id: "value-a", name: "Sales" }],
            },
          ],
          limits: [],
          receiptReading: true,
          requireMealParticipants: false,
        });
      } finally {
        f.dimensionTypes.length = 0;
        f.dimensionValues.length = 0;
      }
    });

    it("replays retries, rejects stale and concurrent commands and rolls back together", async () => {
      const draft = await f.createDraft("anna", { missingReceiptReason: "Lost" });
      const key = randomUUID();
      const submit = (commandKey: string) =>
        f.claims.submit(draft.id, { version: draft.version }, commandKey, f.ctx("anna"));

      f.failNext("expenses.claim.submitted");
      await expect(submit(key)).rejects.toThrow("Synthetic outbox failure");
      f.failNext(null);
      await expect(f.claims.detail(draft.id, f.ctx("anna"))).resolves.toEqual(draft);

      const results = await Promise.allSettled([submit(key), submit(key), submit(randomUUID())]);
      const fulfilled = results.filter((result) => result.status === "fulfilled");
      expect(await f.events(draft.id)).toEqual(["expenses.claim.submitted"]);
      expect(fulfilled.length).toBeGreaterThanOrEqual(1);
      const current = await f.claims.detail(draft.id, f.ctx("anna"));
      expect(current.submissions).toHaveLength(1);
      await expect(
        f.claims.withdraw(draft.id, { version: draft.version }, key, f.ctx("anna"))
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        f.claims.recall(draft.id, { version: draft.version }, randomUUID(), f.ctx("anna"))
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        f.claims.recall(draft.id, { version: current.version }, undefined, f.ctx("anna"))
      ).rejects.toMatchObject({ status: 400 });
    });

    it("requires a current staff profile and lets the employee withdraw a draft", async () => {
      await expect(
        f.claims.create({ draft: claimDraft() }, randomUUID(), f.ctx("outsider"))
      ).rejects.toMatchObject({ status: 403 });
      const draft = await f.createDraft("ben");
      f.profiles.set("ben", "staff-replacement");
      await expect(
        f.claims.withdraw(draft.id, { version: 1 }, randomUUID(), f.ctx("ben"))
      ).rejects.toMatchObject({ status: 403 });
      f.profiles.set("ben", "staff-ben");
      await expect(
        f.claims.withdraw(draft.id, { version: 1 }, randomUUID(), f.ctx("ben"))
      ).resolves.toMatchObject({ status: "WITHDRAWN", actions: { canEdit: false } });
    });
  }
);
