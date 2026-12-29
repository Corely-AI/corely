import { z } from "zod";
import { CurrencyCodeSchema } from "../money/currency.schema";
import { localDateSchema } from "../shared/local-date.schema";

export const FinanceInboxSourceSchema = z.enum([
  "VENDOR_BILL",
  "RECEIPT_DRAFT",
  "EXPENSE",
  "CLAIM",
]);
export const FinanceInboxActionSchema = z.enum([
  "COMPLETE_DRAFT",
  "REVIEW",
  "CORRECT",
  "POST_BILL",
  "RECORD_PAYMENT",
  "RECONCILE",
  "EXPORT",
]);
export const FinanceInboxSourceStatusSchema = z.enum(["AVAILABLE", "UNAVAILABLE", "FAILED"]);

export const ListFinanceInboxInputSchema = z
  .object({
    source: FinanceInboxSourceSchema.optional(),
    action: FinanceInboxActionSchema.optional(),
    fromDate: localDateSchema.optional(),
    toDate: localDateSchema.optional(),
    q: z.string().trim().min(1).max(120).optional(),
    recordId: z.string().trim().min(1).max(256).optional(),
    cursor: z.string().min(1).max(4000).optional(),
    pageSize: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict()
  .refine(({ fromDate, toDate }) => !fromDate || !toDate || fromDate <= toDate, {
    path: ["toDate"],
    message: "End date must be on or after start date",
  })
  .refine(({ recordId, source, cursor }) => !recordId || Boolean(source && !cursor), {
    path: ["recordId"],
    message: "An exact inbox record requires a source and cannot use a cursor",
  });

export const FinanceInboxItemSchema = z.object({
  source: FinanceInboxSourceSchema,
  id: z.string(),
  revision: z.string().min(1).optional(),
  label: z.string().nullable(),
  counterparty: z.string().nullable(),
  date: localDateSchema,
  amountMinor: z.number().int().safe().nullable(),
  outstandingMinor: z.number().int().safe().nonnegative().nullable().optional(),
  currency: CurrencyCodeSchema.nullable(),
  amountScale: z.number().int().min(0).max(4),
  nextAction: FinanceInboxActionSchema,
  responsibleRole: z.enum(["OPERATOR", "REVIEWER", "SUBMITTER", "FINANCE"]),
  overdue: z.boolean().nullable(),
  reviewStatus: z.enum(["DRAFT", "PENDING", "CORRECTION_REQUIRED", "APPROVED"]),
  paymentStatus: z.enum(["NOT_DUE", "OUTSTANDING", "PARTIAL", "SETTLED", "EXCEPTION"]).nullable(),
  filingStatus: z.enum(["NOT_EXPORTED", "EXPORTED", "CHANGED"]).nullable(),
});

export const ListFinanceInboxOutputSchema = z.object({
  items: z.array(FinanceInboxItemSchema),
  sources: z.object({
    VENDOR_BILL: FinanceInboxSourceStatusSchema,
    RECEIPT_DRAFT: FinanceInboxSourceStatusSchema,
    EXPENSE: FinanceInboxSourceStatusSchema,
    CLAIM: FinanceInboxSourceStatusSchema,
  }),
  nextCursor: z.string().nullable(),
});

export type FinanceInboxSource = z.infer<typeof FinanceInboxSourceSchema>;
export type FinanceInboxItem = z.infer<typeof FinanceInboxItemSchema>;
export type ListFinanceInboxInput = z.infer<typeof ListFinanceInboxInputSchema>;
export type ListFinanceInboxOutput = z.infer<typeof ListFinanceInboxOutputSchema>;
