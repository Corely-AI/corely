import { z } from "zod";
import { localDateSchema } from "../shared/local-date.schema";

export const InvoiceReceiptChannelSchema = z.enum(["cash", "bank"]);
export type InvoiceReceiptChannel = z.infer<typeof InvoiceReceiptChannelSchema>;

const InvoiceJournalLinkSchema = z.object({
  id: z.string(),
  entryNumber: z.string(),
  postingDate: localDateSchema,
});
export type InvoiceJournalLink = z.infer<typeof InvoiceJournalLinkSchema>;

export const InvoiceAccountingTraceSchema = z.object({
  invoice: InvoiceJournalLinkSchema,
  reversal: InvoiceJournalLinkSchema.optional(),
  receipts: z.array(z.object({ paymentId: z.string(), journal: InvoiceJournalLinkSchema })),
});
export type InvoiceAccountingTrace = z.infer<typeof InvoiceAccountingTraceSchema>;
