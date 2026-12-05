import type {
  LedgerAccountDto,
  PreviewOpeningBalancesInput,
  PreviewOpeningBalancesOutput,
} from "@corely/contracts";

type OpeningBalanceCurrency = PreviewOpeningBalancesOutput["currency"];

const DEBIT_LABELS = new Set(["Debit", "Nợ", "Soll"]);
const CREDIT_LABELS = new Set(["Credit", "Có", "Haben"]);

/**
 * Reads a positive amount in minor units. VND uses whole đồng; EUR accepts up to two decimals
 * with either a point or a comma (no thousands separators).
 */
function readAmountMinor(amount: string | undefined, currency: OpeningBalanceCurrency) {
  if (currency === "VND") {
    return /^\d+$/.test(amount ?? "") ? Number(amount) : Number.NaN;
  }
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(amount ?? "");
  if (!match) {
    return Number.NaN;
  }
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

export function readOpeningBalanceRows(
  text: string,
  accounts: Array<Pick<LedgerAccountDto, "id" | "code">>,
  currency: OpeningBalanceCurrency = "VND"
): { lines: PreviewOpeningBalancesInput["lines"] } | { invalidRow: number } {
  const accountIds = new Map(accounts.map((account) => [account.code, account.id]));
  const lines: PreviewOpeningBalancesInput["lines"] = [];

  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    if (!raw.trim()) {
      continue;
    }
    const [code, side, amount, kind, partyId, documentRef, dueDate, ...extra] = raw
      .split("\t")
      .map((cell) => cell.trim());
    const accountId = accountIds.get(code);
    const direction = DEBIT_LABELS.has(side ?? "")
      ? "Debit"
      : CREDIT_LABELS.has(side ?? "")
        ? "Credit"
        : undefined;
    const amountMinor = readAmountMinor(amount, currency);
    if (
      !accountId ||
      !direction ||
      !Number.isSafeInteger(amountMinor) ||
      amountMinor <= 0 ||
      extra.length > 0
    ) {
      return { invalidRow: index + 1 };
    }
    if (!kind && !partyId && !documentRef && !dueDate) {
      lines.push({ accountId, direction, amountMinor });
      continue;
    }
    if ((kind !== "customer" && kind !== "supplier") || !partyId || !documentRef) {
      return { invalidRow: index + 1 };
    }
    lines.push({
      accountId,
      direction,
      amountMinor,
      outstandingItem: { kind, partyId, documentRef, dueDate: dueDate || undefined },
    });
  }

  return { lines };
}
