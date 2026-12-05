import { normalizeError } from "@corely/api-client";
import { SessionRequestError } from "@corely/web-shared/session/session-client";
import i18n from "@corely/web-shared/shared/i18n";
import { InvoiceCopyAmountBasisError } from "./invoice-form-values";

export function invoiceActionError(error: unknown, fallback: string): string {
  if (error instanceof InvoiceCopyAmountBasisError) {
    return i18n.t("invoices.vietnameseVat.copyRequiresWholeDong");
  }
  if (error instanceof SessionRequestError) {
    return fallback;
  }
  const problem = normalizeError(error);
  return [400, 409, 422].includes(problem.status) ? problem.detail : fallback;
}
