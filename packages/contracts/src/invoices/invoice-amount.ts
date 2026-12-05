import { MAX_POSTED_MONEY_AMOUNT } from "../money/amount";

export function invoiceAmountLimit(currency: string): number {
  return currency === "VND" ? MAX_POSTED_MONEY_AMOUNT : 2_147_483_647;
}
