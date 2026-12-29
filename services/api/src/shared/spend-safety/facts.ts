import type { SpendHoldReason } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { nearbyDates, similarMerchant } from "./merchant-match";

export type SpendScope = { tenantId: string; workspaceId: string };
export type SpendSourceRef = { kind: "BILL" | "CLAIM" | "RECEIPT"; id: string };
export type SpendFacts = {
  source: SpendSourceRef;
  /** Identifies the current payable snapshot; payment recording does not modify it. */
  basis: unknown;
  /** Current owner evidence used to verify a beneficiary. */
  beneficiaryEvidence?: string;
  partyId: string | null;
  partyName: string | null;
  invoiceNumber: string | null;
  date: string | null;
  currency: string | null;
  amount: number | null;
  scale: number;
  hashes: string[];
  reasons: SpendHoldReason[];
};

export interface SpendSourceReader {
  find(scope: SpendScope, id: string, tx?: TransactionContext): Promise<SpendFacts | null>;
  candidates(
    scope: SpendScope,
    subject: SpendFacts,
    tx?: TransactionContext
  ): Promise<SpendFacts[]>;
}

export const normalizeSpendInvoiceNumber = (value: string) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");

/** Convert owner amounts for a candidate query only when the conversion is exact. */
export function spendAmountAtScale({ amount, scale }: SpendFacts, digits: number) {
  if (amount === null) {
    return null;
  }
  const numerator = BigInt(amount) * 10n ** BigInt(digits);
  const divisor = 10n ** BigInt(scale);
  if (numerator % divisor !== 0n) {
    return null;
  }
  const converted = Number(numerator / divisor);
  return Number.isSafeInteger(converted) ? converted : null;
}

export const sameSpendSource = (left: SpendSourceRef, right: SpendSourceRef) =>
  left.kind === right.kind && left.id === right.id;

export function duplicateSpendReason(subject: SpendFacts, candidate: SpendFacts) {
  if (sameSpendSource(subject.source, candidate.source)) {
    return null;
  }
  if (subject.hashes.some((hash) => candidate.hashes.includes(hash))) {
    return "SAME_DOCUMENT";
  }

  const sameSupplier =
    (subject.partyId !== null && subject.partyId === candidate.partyId) ||
    (subject.partyName &&
      candidate.partyName &&
      similarMerchant(subject.partyName, candidate.partyName));
  if (!sameSupplier) {
    return null;
  }

  const invoice = subject.invoiceNumber && normalizeSpendInvoiceNumber(subject.invoiceNumber);
  if (
    invoice &&
    candidate.invoiceNumber &&
    invoice === normalizeSpendInvoiceNumber(candidate.invoiceNumber)
  ) {
    return "POSSIBLE_DUPLICATE";
  }

  const amount = spendAmountAtScale(subject, candidate.scale);
  if (
    amount !== null &&
    amount === candidate.amount &&
    subject.currency &&
    subject.currency === candidate.currency &&
    subject.date &&
    candidate.date &&
    nearbyDates(subject.date).includes(candidate.date)
  ) {
    return "POSSIBLE_DUPLICATE";
  }
  return null;
}
