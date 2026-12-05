import { ValidationError } from "@corely/kernel";
import type { JournalLineProps } from "./accounting.types";

export function checkedAccountingAmount(
  value: number | bigint,
  overflowMessage = "The accounting total exceeds the supported exact amount range."
): number {
  const amount = Number(value);
  if (!Number.isSafeInteger(amount)) {
    throw new ValidationError(overflowMessage);
  }
  return amount;
}

export function sumAccountingAmounts(amounts: readonly number[], overflowMessage?: string): number {
  const sum = amounts.reduce((total, amount) => total + BigInt(amount), 0n);
  return checkedAccountingAmount(sum, overflowMessage);
}

export function isValidJournalLineAmount(amount: unknown): amount is number {
  return typeof amount === "number" && Number.isSafeInteger(amount) && amount > 0;
}

type JournalMoneyLine = Partial<Pick<JournalLineProps, "amountCents" | "currency">>;

export function journalMoneyError(
  lines: readonly JournalMoneyLine[],
  baseCurrency: string | undefined
): string | undefined {
  if (lines.some((line) => !isValidJournalLineAmount(line.amountCents))) {
    return "Journal amounts must be positive integers within the supported exact amount range.";
  }
  if (lines.some((line) => !line.currency)) {
    return "Every journal line must have a currency.";
  }

  // Reports use a single base currency. Never mix whole dong with another currency's units.
  const isVndLedger = baseCurrency?.toUpperCase() === "VND";
  if (lines.some((line) => line.currency?.toUpperCase() === "VND" && line.currency !== "VND")) {
    return "Use the uppercase ISO code VND for Vietnamese dong amounts.";
  }
  if (lines.some((line) => (line.currency === "VND") !== isVndLedger)) {
    return "VND amounts require a VND ledger, and VND ledgers require every line to use VND.";
  }

  return undefined;
}
