export const MAX_POSTED_MONEY_AMOUNT = Number.MAX_SAFE_INTEGER;

export function currencyMinorUnitDigits(currency: string): number {
  return (
    new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}

export function moneyAmountFromStorage(value: number | { toString(): string }): number {
  const serialized = typeof value === "number" ? undefined : value.toString();
  const amount = typeof value === "number" ? value : Number(serialized);
  if ((serialized !== undefined && !/^-?\d+$/.test(serialized)) || !Number.isSafeInteger(amount)) {
    throw new RangeError("Stored money amount is outside the safe integer range");
  }
  return amount;
}
