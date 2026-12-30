import { z } from "zod";
import { ExpenseMealDetailsSchema } from "./deductibility.types";
import { localDateSchema } from "../shared/local-date.schema";
import { currencyMinorUnitDigits } from "../money/amount";

export const ExpenseReceiptEmailSettingsSchema = z.object({
  available: z.boolean(),
  enabled: z.boolean(),
  address: z.string().nullable(),
  personalAddress: z.string().nullable(),
  canManage: z.boolean(),
  canForward: z.boolean(),
  requireMealParticipants: z.boolean().optional(),
});
export const SetExpenseReceiptEmailSchema = z.object({ enabled: z.boolean() });
export const AssignExpenseReceiptSchema = z.object({ userId: z.string().min(1) });

export const CompanyReceiptPaymentMethodSchema = z.enum(["COMPANY_CARD", "AUTOMATIC_DEBIT"]);
export const CompanyReceiptDetailsSchema = z
  .object({
    paymentMethod: CompanyReceiptPaymentMethodSchema.nullable(),
    businessPurpose: z.string().trim().max(500),
    mealDetails: ExpenseMealDetailsSchema.optional(),
  })
  .strict();

export const ExpenseReceiptDraftFieldsSchema = z.object({
  merchant: z.string().trim().max(255).nullable(),
  expenseDate: localDateSchema.nullable(),
  amountCents: z.number().int().positive().max(2147483647).nullable(),
  amountScale: z.number().int().min(0).max(4).optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable(),
  category: z.string().trim().max(120).nullable(),
  companyReceipt: CompanyReceiptDetailsSchema.optional(),
});

export const ExpenseReceiptDraftSchema = ExpenseReceiptDraftFieldsSchema.extend({
  id: z.string(),
  filename: z.string(),
  receivedAt: z.string().datetime(),
  claimantUserId: z.string().nullable(),
  submittedExpenseId: z.string().nullable(),
  spendReviewRequested: z.boolean().optional(),
});

export const ListExpenseReceiptDraftsSchema = z.object({
  items: z.array(ExpenseReceiptDraftSchema),
  nextCursor: z.string().nullable(),
  canReview: z.boolean(),
});

export const UpdateExpenseReceiptDraftSchema = ExpenseReceiptDraftFieldsSchema.extend({
  submit: z.boolean().default(false),
});

/**
 * Direct uploads travel as base64 JSON through the CLI ingress, whose host limits request
 * bodies to 4 MB. A 2 MiB file encodes to about 2.8 MB.
 */
export const EXPENSE_RECEIPT_UPLOAD_MAX_BYTES = 2 * 1024 * 1024;
export const ExpenseReceiptContentTypeSchema = z.enum([
  "application/pdf",
  "image/jpeg",
  "image/png",
]);
export const UploadExpenseReceiptSchema = z
  .object({
    fileName: z.string().trim().min(1).max(255),
    companyCapture: z.literal(true).optional(),
    contentType: ExpenseReceiptContentTypeSchema,
    base64: z
      .string()
      .min(1)
      .max(Math.ceil(EXPENSE_RECEIPT_UPLOAD_MAX_BYTES / 3) * 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
    // Clients also send the key as an HTTP header, so it is limited to header-safe characters.
    idempotencyKey: z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/),
  })
  .strict();

export type ExpenseReceiptEmailSettings = z.infer<typeof ExpenseReceiptEmailSettingsSchema>;
export type ExpenseReceiptDraft = z.infer<typeof ExpenseReceiptDraftSchema>;
export type ExpenseReceiptDraftFields = z.infer<typeof ExpenseReceiptDraftFieldsSchema>;
export type ListExpenseReceiptDrafts = z.infer<typeof ListExpenseReceiptDraftsSchema>;
export type ExpenseReceiptContentType = z.infer<typeof ExpenseReceiptContentTypeSchema>;
export type UploadExpenseReceipt = z.infer<typeof UploadExpenseReceiptSchema>;

/** Older emailed receipt drafts stored hundredths. Company capture used ISO minor units. */
export function expenseReceiptAmountScale(
  draft: Pick<ExpenseReceiptDraftFields, "amountScale" | "companyReceipt" | "currency">
) {
  return (
    draft.amountScale ??
    (draft.companyReceipt && draft.currency ? currencyMinorUnitDigits(draft.currency) : 2)
  );
}

export const EMAILED_EXPENSE_PREFIX = "email-receipt-";
