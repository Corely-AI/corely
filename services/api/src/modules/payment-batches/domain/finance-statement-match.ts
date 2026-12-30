import type {
  FinanceStatementCandidate,
  FinanceStatementMatch,
  FinanceStatementRow,
  FinanceStatementSource,
} from "@corely/contracts";

export type StatementTarget = FinanceStatementCandidate & {
  aliases: string[];
  recorded: Array<{ date: string; amountMinor: number }>;
};
type Result = Pick<FinanceStatementMatch, "status" | "candidates">;
const normalized = (value: string) =>
  value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");

export function statementAmountAtScale(
  row: Pick<FinanceStatementRow, "amountMinor" | "scale">,
  scale: number
): number | null {
  const atMaxScale = BigInt(row.amountMinor) * 10n ** BigInt(3 - row.scale);
  const divisor = 10n ** BigInt(3 - scale);
  if (atMaxScale % divisor !== 0n) {
    return null;
  }
  const converted = Number(atMaxScale / divisor);
  return Number.isSafeInteger(converted) ? converted : null;
}

function eligible(row: FinanceStatementRow, target: StatementTarget): boolean {
  const amount = statementAmountAtScale(row, target.scale);
  return (
    target.canRecord &&
    target.currency === row.currency &&
    amount !== null &&
    amount > 0 &&
    amount <= target.availableMinor
  );
}

function alreadyRecorded(row: FinanceStatementRow, target: StatementTarget) {
  if (row.currency !== target.currency) {
    return false;
  }
  const amountMinor = statementAmountAtScale(row, target.scale);
  return target.recorded.some(
    (entry) => entry.date === row.date && entry.amountMinor === amountMinor
  );
}

export function matchFinanceStatement(
  row: FinanceStatementRow,
  source: FinanceStatementSource,
  targets: StatementTarget[]
): Result {
  const direction = source === "BANK" ? "DEBIT" : "CREDIT";
  if (row.direction !== direction) {
    return { status: "UNSUPPORTED_DIRECTION", candidates: [] };
  }
  const reference = normalized(row.reference);
  const referenced = reference
    ? targets.filter(({ reference: primary, aliases }) =>
        [primary, ...aliases].some((value) => normalized(value) === reference)
      )
    : [];
  const suggested = referenced.length
    ? referenced
    : targets.filter(
        (target) =>
          alreadyRecorded(row, target) ||
          (eligible(row, target) &&
            statementAmountAtScale(row, target.scale) === target.availableMinor)
      );
  const possibleDuplicate = suggested.some((target) => alreadyRecorded(row, target));
  const candidates = suggested.map((target) => ({
    source: target.source,
    revision: target.revision,
    reference: target.reference,
    payee: target.payee,
    currency: target.currency,
    scale: target.scale,
    availableMinor: target.availableMinor,
    canRecord: !possibleDuplicate && eligible(row, target),
  }));
  if (possibleDuplicate) {
    return { status: "POSSIBLE_DUPLICATE", candidates };
  }
  if (candidates.length === 0) {
    return { status: "UNMATCHED", candidates };
  }
  if (!candidates.some(({ canRecord }) => canRecord)) {
    return { status: "MISMATCH", candidates };
  }
  if (candidates.length > 1) {
    return { status: "AMBIGUOUS", candidates };
  }
  const target = candidates[0];
  return {
    status:
      statementAmountAtScale(row, target.scale) === target.availableMinor ? "EXACT" : "PARTIAL",
    candidates,
  };
}
