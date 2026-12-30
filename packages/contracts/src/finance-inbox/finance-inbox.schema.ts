import { z } from "zod";
import { CurrencyCodeSchema } from "../money/currency.schema";
import { localDateSchema, utcInstantSchema } from "../shared/local-date.schema";
import { ExpenseClaimSchema } from "../expenses/expense-claim.schema";
import { VendorBillReviewSchema } from "../purchasing/vendor-bill-review.schema";
import { BillPaymentSchema } from "../purchasing/vendor-bill.types";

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

const financeFilters = z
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
  .strict();

export const ListFinanceInboxInputSchema = financeFilters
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
  canRouteDocument: z.boolean().optional(),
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

export const FinanceRegisterPaymentFilterSchema = z.enum([
  "OPEN",
  "SETTLED",
  "NOT_DUE",
  "EXCEPTION",
]);
export const ListFinanceRegisterInputSchema = financeFilters
  .extend({
    status: FinanceRegisterPaymentFilterSchema.optional(),
    reviewStatus: FinanceInboxItemSchema.shape.reviewStatus.optional(),
    dateField: z.enum(["RECEIVED", "DOCUMENT", "DUE"]).default("RECEIVED"),
    order: z.enum(["NEWEST", "OLDEST"]).default("NEWEST"),
    overdueOnly: z
      .literal("true")
      .transform(() => true as const)
      .optional(),
    recordId: z.string().trim().min(1).max(128).optional(),
  })
  .superRefine(({ fromDate, toDate, recordId, source, cursor }, ctx) => {
    if (fromDate && toDate && fromDate > toDate) {
      ctx.addIssue({
        code: "custom",
        path: ["toDate"],
        message: "End date must be on or after start date",
      });
    }
    if (recordId && (!source || cursor)) {
      ctx.addIssue({
        code: "custom",
        path: ["recordId"],
        message: "Exact lookup requires a source and no cursor",
      });
    }
  });

export const FinanceRegisterDetailsSchema = z.object({
  reference: z.string().nullable(),
  invoiceNumber: z.string().nullable(),
  category: z.string().nullable(),
  description: z.string().nullable(),
  receivedAt: utcInstantSchema,
  invoiceDate: localDateSchema.nullable(),
  dueDate: localDateSchema.nullable(),
  outstandingMinor: z.number().int().safe().nonnegative().nullable(),
  paymentMethod: z.string().nullable(),
  paymentDate: localDateSchema.nullable(),
  paymentReference: z.string().nullable(),
  submittedBy: z.string().nullable(),
  reviewSubmittedAt: utcInstantSchema.optional(),
  assignedReviewer: z.string().nullable(),
  ownerStatus: z.string(),
  hasDocuments: z.boolean(),
  hasPaymentHistory: z.boolean(),
});
export const FinanceRegisterRecordSchema = FinanceInboxItemSchema.extend({
  nextAction: FinanceInboxActionSchema.nullable(),
  register: FinanceRegisterDetailsSchema,
});
export const ListFinanceRegisterOutputSchema = ListFinanceInboxOutputSchema.extend({
  items: z.array(FinanceRegisterRecordSchema),
  pageTotals: z.array(
    z.object({
      currency: CurrencyCodeSchema,
      scale: z.number().int(),
      amountMinor: z.string(),
      outstandingMinor: z.string(),
    })
  ),
});
export type FinanceRegisterDetails = z.infer<typeof FinanceRegisterDetailsSchema>;
export type FinanceRegisterRecord = z.infer<typeof FinanceRegisterRecordSchema>;
export type ListFinanceRegisterInput = z.infer<typeof ListFinanceRegisterInputSchema>;
export type ListFinanceRegisterOutput = z.infer<typeof ListFinanceRegisterOutputSchema>;

export const FinanceRecordHistorySchema = z.discriminatedUnion("source", [
  z.object({
    source: z.literal("supplier"),
    review: VendorBillReviewSchema.pick({ history: true, settlement: true, accounted: true }),
    payments: z.array(BillPaymentSchema).nullable(),
  }),
  z.object({
    source: z.literal("claim"),
    review: ExpenseClaimSchema.shape.history,
    bookkeeping: ExpenseClaimSchema.shape.bookkeeping,
  }),
]);
