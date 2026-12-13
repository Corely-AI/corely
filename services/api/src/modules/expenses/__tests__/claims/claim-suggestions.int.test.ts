import { randomUUID } from "node:crypto";
import { ExpenseClaimReadingFailedCode } from "@corely/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RawReceiptReading } from "../../domain/claims/receipt-reading";
import { claimDatabase, createClaimFixture, pngBytes, type ClaimFixture } from "./claim-fixture";

const status = (value: number) => ({ status: value });
const readingFailed = { response: { code: ExpenseClaimReadingFailedCode }, status: 503 };
const printed = (value: string, evidence = value) => ({ value, evidence, certain: true });
const reading: RawReceiptReading = {
  isReceipt: true,
  merchant: printed("Hotel Adler"),
  date: printed("2026-12-07", "07.12.2026"),
  total: printed("120,00", "Summe 120,00 €"),
  currency: "EUR",
  category: "travel",
};

describe.skipIf(!claimDatabase)("expense claim suggestions on PostgreSQL", () => {
  let f: ClaimFixture;
  beforeEach(async () => {
    f = await createClaimFixture();
    f.reader.next = reading;
  });
  afterEach(() => f.close());

  const attached = async (userId = "anna") => {
    const draft = await f.createDraft(userId);
    return f.attach(draft.id, draft.version, userId);
  };

  describe("receipt reading", () => {
    it("suggests values without changing the claim or the original", async () => {
      const claim = await attached();
      const receipt = claim.receipts[0];
      const result = await f.readings.read(claim.id, receipt.id, f.ctx("anna"));
      expect(result).toMatchObject({
        receiptId: receipt.id,
        merchant: { value: "Hotel Adler" },
        total: { value: { amountCents: 12_000, currency: "EUR" }, needsCheck: false },
      });
      expect(await f.claims.detail(claim.id, f.ctx("anna"))).toEqual(claim);
      expect(f.reader.calls[0]).toMatchObject({ mediaType: "image/png" });
      expect(f.reader.calls[0].bytes.subarray(0, 8)).toEqual(pngBytes().subarray(0, 8));
      expect(await f.audits(claim.id)).toContain("expenses.claim.receipt-read");
      expect(await f.events(claim.id)).toEqual([]);

      // Asking again uses the stored reading, until another model or prompt is configured.
      f.reader.next = new Error("Provider down");
      expect(await f.readings.read(claim.id, receipt.id, f.ctx("anna"))).toEqual(result);
      expect(f.reader.calls).toHaveLength(1);
      f.reader.source = { provider: "fake", model: "other", promptVersion: "v1" };
      await expect(f.readings.read(claim.id, receipt.id, f.ctx("anna"))).rejects.toMatchObject(
        readingFailed
      );
    });

    it("reads only receipts of the caller's own editable claim", async () => {
      const claim = await attached();
      const receiptId = claim.receipts[0].id;
      const read = (userId: string, workspace?: string) =>
        f.readings.read(claim.id, receiptId, f.ctx(userId, workspace));
      await expect(read("ben")).rejects.toMatchObject(status(404));
      await expect(read("anna", "other")).rejects.toMatchObject(status(404));
      await expect(read("max")).rejects.toMatchObject(status(403));
      await expect(f.readings.read(claim.id, randomUUID(), f.ctx("anna"))).rejects.toMatchObject(
        status(404)
      );
      await f.claims.submit(claim.id, { version: claim.version }, randomUUID(), f.ctx("anna"));
      await expect(read("anna")).rejects.toMatchObject(status(409));
      await expect(read("rita")).rejects.toMatchObject(status(404));
      expect(f.reader.calls).toEqual([]);
    });

    it("leaves manual entry working when AI is off or fails", async () => {
      const claim = await attached();
      const read = () => f.readings.read(claim.id, claim.receipts[0].id, f.ctx("anna"));
      const available = async () => (await f.claims.options(f.ctx("anna"))).receiptReading;
      expect(await available()).toBe(true);
      f.reader.next = new Error("Timeout");
      await expect(read()).rejects.toMatchObject(readingFailed);
      f.apps.delete("ai-copilot");
      expect(await available()).toBe(false);
      await expect(read()).rejects.toMatchObject(readingFailed);
      f.apps.add("ai-copilot");
      f.reader.source = null;
      expect(await available()).toBe(false);
      await expect(read()).rejects.toMatchObject(readingFailed);
      expect(f.reader.calls).toHaveLength(1);
      f.reader.source = { provider: "fake", model: "fake", promptVersion: "v1" };
      f.storage.objects.clear();
      await expect(read()).rejects.toMatchObject(readingFailed);
      expect(f.reader.calls).toHaveLength(1);

      const submitted = await f.claims.submit(
        claim.id,
        { version: claim.version },
        randomUUID(),
        f.ctx("anna")
      );
      expect(submitted.status).toBe("SUBMITTED");
    });
  });

  describe("possible duplicates", () => {
    const find = (id: string, userId: string, workspace?: string) =>
      f.duplicates.find(id, f.ctx(userId, workspace)).then(({ items }) => items);

    it("shows a reviewer the same file claimed by two people", async () => {
      const bytes = pngBytes("same file");
      const first = await f.submitted("anna", { merchant: "Hotel Adler" }, bytes);
      const second = await f.submitted("ben", { merchant: "Taxi Nord", amountCents: 1 }, bytes);
      expect(await find(second.id, "rita")).toEqual([
        {
          claimId: first.id,
          status: "SUBMITTED",
          employeeName: "anna Example",
          merchant: "Hotel Adler",
          expenseDate: "2026-12-08",
          amountCents: 12345,
          currency: "EUR",
          reasons: ["SAME_FILE"],
        },
      ]);
      // Employees are never told about other people's claims.
      expect(await find(second.id, "ben")).toEqual([]);
      await expect(find(first.id, "ben")).rejects.toMatchObject(status(404));
      await expect(find(first.id, "rita", "other")).rejects.toMatchObject(status(404));
      // Nothing happened to either claim.
      const unchanged = await f.claims.detail(first.id, f.ctx("anna"));
      expect([unchanged.status, unchanged.version]).toEqual(["SUBMITTED", first.version]);
    });

    it("hides drafts, corrections and claims of other reviewers", async () => {
      const bytes = pngBytes("shared");
      const draft = await f.createDraft("anna");
      await f.attach(draft.id, draft.version, "anna", bytes);
      await f.configure({
        thresholds: [{ currency: "EUR", amountCents: 50_000, reviewerUserId: "vera" }],
      });
      await f.submitted("anna", { amountCents: 60_000 }, bytes);
      const claim = await f.submitted("ben", {}, bytes);
      expect(await find(claim.id, "rita")).toEqual([]);
    });

    it("compares the employee's own claims, also while drafting", async () => {
      const first = await f.submitted("anna", { merchant: "DB Vertrieb GmbH" });
      const similar = await f.createDraft("anna", {
        merchant: "DB Vertrieb",
        expenseDate: "2026-12-09",
      });
      await f.createDraft("anna", { merchant: "DB Vertrieb", expenseDate: "2026-12-01" });
      const withdrawn = await f.createDraft("anna", { merchant: "DB Vertrieb" });
      const { version } = withdrawn;
      await f.claims.withdraw(withdrawn.id, { version }, randomUUID(), f.ctx("anna"));
      expect(await find(similar.id, "anna")).toMatchObject([
        { claimId: first.id, reasons: ["SAME_DETAILS"] },
      ]);
    });
  });
});
