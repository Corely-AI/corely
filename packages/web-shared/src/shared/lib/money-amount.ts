/** Convert a nonnegative amount entered in major units without using floating-point arithmetic. */
export function parseMinorUnitDecimal(value: string, digits: number): number | undefined {
  const decimal = value.trim().replace(",", ".");
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(decimal) || (digits === 0 && decimal.includes("."))) {
    return undefined;
  }
  const [whole, fraction = ""] = decimal.split(".");
  if (fraction.length > digits) {
    return undefined;
  }
  const amount = Number(`${whole || "0"}${fraction.padEnd(digits, "0")}`);
  return Number.isSafeInteger(amount) ? amount : undefined;
}

/** Produce the exact amount in major units for numeric inputs and exports. */
export function formatMinorUnitDecimal(amount: number, digits: number): string {
  const sign = amount < 0 ? "-" : "";
  const magnitude = String(Math.abs(amount)).padStart(digits + 1, "0");
  return digits === 0
    ? `${sign}${magnitude}`
    : `${sign}${magnitude.slice(0, -digits)}.${magnitude.slice(-digits)}`;
}
