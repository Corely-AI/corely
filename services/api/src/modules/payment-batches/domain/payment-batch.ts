import type {
  PaymentBatchLine,
  PaymentBatchSource,
  PaymentBatchSourceKind,
} from "@corely/contracts";
import { ConflictError, ValidationError } from "@corely/kernel";

export class PaymentBatchChangedError extends ConflictError {}

export const paymentSourceKey = ({ kind, id }: PaymentBatchSource) => `${kind}:${id}`;

export const sourceKinds = (sources: readonly PaymentBatchSource[]): PaymentBatchSourceKind[] =>
  [...new Set(sources.map(({ kind }) => kind))].sort();

export function paymentBatchSubtotals(lines: PaymentBatchLine[]) {
  const sums = new Map<string, { amount: bigint; scale: number }>();
  for (const { state, amountMinor, currency, scale } of lines) {
    if (state !== "READY" || amountMinor === null || currency === null || scale === null) {
      continue;
    }
    const prior = sums.get(currency);
    const digits = Math.max(prior?.scale ?? 0, scale);
    const priorAmount = prior ? prior.amount * 10n ** BigInt(digits - prior.scale) : 0n;
    const lineAmount = BigInt(amountMinor) * 10n ** BigInt(digits - scale);
    sums.set(currency, { amount: priorAmount + lineAmount, scale: digits });
  }
  return [...sums.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([currency, { amount, scale }]) => {
      if (amount > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new ValidationError("The total for a currency exceeds the supported amount");
      }
      return { currency, amountMinor: Number(amount), scale };
    });
}
