import type { VendorBillDto } from "@corely/contracts";
import { formatMinorUnitMoney, formatMoney } from "@/shared/lib/formatters";
import { parseMinorUnitDecimal } from "@corely/web-shared/shared/lib/money-amount";

export function parseVendorBillLineAmounts(
  line: { quantity: string; unitCost: string },
  wholeDong: boolean
) {
  return {
    quantity: wholeDong ? (parseMinorUnitDecimal(line.quantity, 0) ?? NaN) : Number(line.quantity),
    unitCostCents: parseMinorUnitDecimal(line.unitCost, 0) ?? NaN,
  };
}

export function validVendorBillLineAmounts(
  lines: { quantity: number; unitCostCents: number }[],
  wholeDong: boolean
) {
  const validLines = lines.every(
    ({ quantity, unitCostCents }) =>
      Number.isFinite(quantity) && quantity > 0 && Number.isSafeInteger(unitCostCents)
  );
  return (
    validLines &&
    (!wholeDong ||
      Number.isSafeInteger(
        lines.reduce((sum, line) => sum + line.quantity * line.unitCostCents, 0)
      ))
  );
}

export function formatVendorBillMoney(
  amount: number,
  currency: string | null,
  locale: string,
  amountScale?: number | null
) {
  if (!currency || !/^[A-Z]{3}$/.test(currency)) {
    return "—";
  }
  if (currency === "VND") {
    if (amountScale === 0) {
      return formatMinorUnitMoney(amount, locale, currency, 0);
    }
    if (amount % 100 !== 0) {
      return formatMinorUnitMoney(amount, locale, currency, 2);
    }
  }
  return formatMoney(amount, locale, currency);
}

export function canRecordVendorBillPayment(bill: VendorBillDto): boolean {
  return (
    (bill.allowsExternalSettlement ||
      bill.status === "POSTED" ||
      bill.status === "PARTIALLY_PAID") &&
    Boolean(bill.currency) &&
    bill.totals.dueCents > 0
  );
}
