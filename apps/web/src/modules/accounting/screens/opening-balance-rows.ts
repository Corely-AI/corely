import type { LedgerAccountDto, PreviewOpeningBalancesInput } from "@corely/contracts";

export function readOpeningBalanceRows(
  text: string,
  accounts: Array<Pick<LedgerAccountDto, "id" | "code">>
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
    const direction =
      side === "Debit" || side === "Nợ"
        ? "Debit"
        : side === "Credit" || side === "Có"
          ? "Credit"
          : undefined;
    const amountMinor = Number(amount);
    if (
      !accountId ||
      !direction ||
      !/^\d+$/.test(amount ?? "") ||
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
