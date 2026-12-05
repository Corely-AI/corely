import { JournalLineInputSchema } from "@corely/contracts";
import { describe, expect, it } from "vitest";
import { journalMoneyError, sumAccountingAmounts } from "./accounting-amount";
import type { JournalLineProps } from "./accounting.types";
import { JournalEntryAggregate } from "./journal-entry.aggregate";

const now = new Date("2026-12-01T10:00:00.000Z");

function draft(amounts: readonly number[]) {
  const lines: JournalLineProps[] = amounts.map((amountCents, index) => ({
    id: String(index),
    ledgerAccountId: "account-" + index,
    direction: index % 2 === 0 ? "Debit" : "Credit",
    currency: "VND",
    amountCents,
  }));

  return JournalEntryAggregate.createDraft({
    id: "entry",
    tenantId: "tenant",
    postingDate: "2026-12-01",
    memo: "Service sale",
    lines,
    createdBy: "accountant",
    now,
  });
}

describe("journal amount precision", () => {
  it.each([12_345, 2_500_000_001])("posts exactly %i VND", (amount) => {
    const entry = draft([amount, amount]);
    entry.post({ entryNumber: "JE-1", postedBy: "accountant", now });
    expect(entry.status).toBe("Posted");
    expect(entry.getTotalDebits()).toBe(amount);
    expect(entry.getTotalCredits()).toBe(amount);
  });

  it("rejects fractional and unsafe amounts at the contract and domain boundaries", () => {
    for (const amount of [12_345.1, Number.MAX_SAFE_INTEGER + 1]) {
      const entry = draft([amount, amount]);
      const input = {
        ledgerAccountId: "cash",
        direction: "Debit",
        amountCents: amount,
        currency: "VND",
      };
      expect(JournalLineInputSchema.safeParse(input).success).toBe(false);
      expect(() => entry.post({ entryNumber: "JE-1", postedBy: "accountant", now })).toThrow(
        /positive integers/
      );
    }
  });

  it("does not mistake rounded unsafe totals for a balanced entry", () => {
    const entry = draft([Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, 1, 2]);
    expect(() => entry.post({ entryNumber: "JE-1", postedBy: "accountant", now })).toThrow(
      /supported exact amount range/
    );
    expect(entry.status).toBe("Draft");
    expect(sumAccountingAmounts([Number.MAX_SAFE_INTEGER, 2, -2])).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("keeps VND and two-decimal ledger amounts separate", () => {
    const vnd = { currency: "VND", amountCents: 2_500_000_001 };
    const eur = { currency: "EUR", amountCents: 12_345 };
    expect(journalMoneyError([vnd], "VND")).toBeUndefined();
    expect(journalMoneyError([{ ...vnd, currency: "vNd" }], "VND")).toMatch(/uppercase ISO code/);
    expect(journalMoneyError([eur], "EUR")).toBeUndefined();
    expect(journalMoneyError([vnd], "EUR")).toMatch(/VND ledger/);
    expect(journalMoneyError([eur, vnd], "VND")).toMatch(/VND ledger/);
  });
});
