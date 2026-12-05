import { ValidationError } from "@corely/kernel";
import {
  currencyMinorUnitDigits,
  invoiceAmountLimit,
  invoiceLineNetCents,
} from "@corely/contracts";

const currencies = new Set(Intl.supportedValuesOf("currency"));
const maxQuantity = 2_147_483_647;

export function validateInvoiceCurrency(currency: string): void {
  if (
    !currencies.has(currency) ||
    (currency !== "VND" && currencyMinorUnitDigits(currency) !== 2)
  ) {
    throw new ValidationError("Choose VND or a supported two-decimal currency.");
  }
}

export function validateInvoiceLineAmounts(
  lines: ReadonlyArray<{ qty?: number; unitPriceCents?: number }>,
  currency: string,
  sourceType?: string | null
): void {
  const maxAmount = invoiceAmountLimit(currency);
  let subtotalCents = 0;
  for (const { qty, unitPriceCents } of lines) {
    if (
      typeof qty !== "number" ||
      !Number.isFinite(qty) ||
      qty <= 0 ||
      qty > maxQuantity ||
      typeof unitPriceCents !== "number" ||
      !Number.isSafeInteger(unitPriceCents) ||
      unitPriceCents < 0 ||
      unitPriceCents > maxAmount
    ) {
      throw new ValidationError(
        "Invoice lines require a positive quantity and a valid price in the currency's minor unit."
      );
    }
    const lineAmount = invoiceLineNetCents(qty, unitPriceCents, sourceType);
    if (!Number.isSafeInteger(lineAmount) || lineAmount > maxAmount - subtotalCents) {
      throw new ValidationError("Invoice subtotal exceeds the supported amount.");
    }
    subtotalCents += lineAmount;
  }
}
