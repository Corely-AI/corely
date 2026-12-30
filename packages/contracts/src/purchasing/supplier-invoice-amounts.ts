const STANDARD_LIMIT = 2_000_000_000;
export const SUPPLIER_INVOICE_VND_LIMIT = STANDARD_LIMIT * 100;

export function supplierInvoiceAmountLimit(currency: string) {
  return currency === "VND" ? SUPPLIER_INVOICE_VND_LIMIT : STANDARD_LIMIT;
}
