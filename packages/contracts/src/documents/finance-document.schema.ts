import { z } from "zod";
import { localDateSchema as date } from "../shared/local-date.schema";
import {
  EXPENSE_RECEIPT_UPLOAD_MAX_BYTES,
  UploadExpenseReceiptSchema,
} from "../expenses/expense-receipt-email.schema";
import { FinanceDocumentFileSchema } from "./finance-document-file.schema";
export {
  FinanceDocumentFileSchema,
  type FinanceDocumentFile,
} from "./finance-document-file.schema";

export const FINANCE_MANUAL_EXPENSE_PREFIX = "manual:";

export const FinanceDocumentSourceSchema = z.enum(["supplier", "expense", "claim", "invoice"]);
export type FinanceDocumentSource = z.infer<typeof FinanceDocumentSourceSchema>;

const token = z.string().trim().min(1).max(200);
export const FinanceDocumentListQuerySchema = z
  .object({
    source: FinanceDocumentSourceSchema.default("supplier"),
    search: z.string().trim().max(120).optional(),
    supplierId: token.optional(),
    category: token.optional(),
    from: date.optional(),
    to: date.optional(),
    audience: z.enum(["mine", "review", "bookkeeping"]).default("mine"),
    cursor: z.string().max(500).optional(),
    pageSize: z.coerce.number().int().min(1).max(25).default(15),
  })
  .strict()
  .refine(({ from, to }) => !from || !to || from <= to, "The end date must follow the start date");
export type FinanceDocumentListQuery = z.infer<typeof FinanceDocumentListQuerySchema>;

export const FinanceDocumentItemSchema = z.object({
  id: token,
  recordId: token,
  reference: z.string(),
  title: z.string(),
  counterparty: z.string().nullable(),
  category: z.string(),
  date,
});
export const FinanceDocumentListSchema = z.object({
  items: z.array(FinanceDocumentItemSchema),
  nextCursor: z.string().nullable(),
});
export const FinanceDocumentDetailSchema = z.object({
  item: FinanceDocumentItemSchema,
  files: z.array(FinanceDocumentFileSchema),
  paymentPdfs: z.array(z.object({ id: token, paidOn: date, reversed: z.boolean() })),
});
export const FinanceDocumentDownloadSchema = z.object({ url: z.string().url() });
export const FINANCE_SUPPORTING_DOCUMENT_UPLOAD_MAX_BYTES = EXPENSE_RECEIPT_UPLOAD_MAX_BYTES;
export const FinanceSupportingDocumentUploadSchema = UploadExpenseReceiptSchema.pick({
  fileName: true,
  contentType: true,
  base64: true,
  idempotencyKey: true,
}).extend({ confirmed: z.literal(true) });
export type FinanceDocumentItem = z.infer<typeof FinanceDocumentItemSchema>;
export type FinanceDocumentList = z.infer<typeof FinanceDocumentListSchema>;
export type FinanceDocumentDetail = z.infer<typeof FinanceDocumentDetailSchema>;
export type FinanceSupportingDocumentUpload = z.infer<typeof FinanceSupportingDocumentUploadSchema>;
