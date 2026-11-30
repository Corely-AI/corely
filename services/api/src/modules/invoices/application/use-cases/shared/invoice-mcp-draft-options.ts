import type { InvoiceDto } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

export type InvoiceMcpDraftOptions = {
  previewOnly?: boolean;
  transaction?: TransactionContext;
  verify?: (invoice: InvoiceDto) => void;
};
