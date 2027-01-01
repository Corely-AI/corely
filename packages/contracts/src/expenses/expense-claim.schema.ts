import { z } from "zod";
import { ExpenseMealDetailsSchema, isExpenseMealCategory } from "./deductibility.types";
import { EntityDimensionAssignmentSchema } from "../common/customization/custom-attributes";
import { CurrencyCodeSchema } from "../money/currency.schema";
import { localDateSchema, utcInstantSchema } from "../shared/local-date.schema";
import { PaymentEvidenceMethodSchema } from "../shared/payment-evidence-method.schema";

/**
 * Employee expense claims (#342). A claim asks the company to pay back money an employee spent.
 * It stays separate from the business Expense record and from supplier bills. Amounts are integer
 * minor units of the claim currency, following the existing `*Cents` naming.
 */
export const EXPENSE_CLAIM_CATEGORIES = [
  "travel",
  "meals",
  "MEALS_CLIENT_ENTERTAINMENT",
  "MEALS_TEAM_EMPLOYEE",
  "GIFTS_BUSINESS_PARTNER",
  "office_supplies",
  "software",
  "hardware",
  "education",
  "phone_internet",
  "other",
] as const;
export const ExpenseClaimCategorySchema = z.enum(EXPENSE_CLAIM_CATEGORIES);

export const MAX_EXPENSE_CLAIM_RECEIPTS = 5;
export const MAX_EXPENSE_CLAIM_RECEIPT_BYTES = 3 * 1024 * 1024;
const MAX_AMOUNT = 2_147_483_647;

const currencyNames = new Intl.DisplayNames(["en"], { type: "currency", fallback: "none" });
export const ExpenseClaimCurrencySchema = CurrencyCodeSchema.refine(
  (code) => currencyNames.of(code) !== undefined,
  "Choose a supported currency"
);
export const ExpenseClaimAmountSchema = z.number().int().positive().max(MAX_AMOUNT);

export const ExpenseClaimDraftSchema = z
  .object({
    merchant: z.string().trim().max(160),
    expenseDate: localDateSchema.nullable(),
    amountCents: ExpenseClaimAmountSchema.nullable(),
    currency: ExpenseClaimCurrencySchema,
    category: ExpenseClaimCategorySchema.nullable(),
    purpose: z.string().trim().max(500),
    mealDetails: ExpenseMealDetailsSchema.optional(),
    allocation: z.array(EntityDimensionAssignmentSchema).max(20).default([]),
    /** The employee paid with their own money. Supplier bills belong in Purchasing. */
    paidPersonally: z.boolean(),
    missingReceiptReason: z.string().trim().max(500).nullable().default(null),
    /** Why the claim should be accepted although it is above the workspace limit. */
    overLimitReason: z.string().trim().max(500).nullable().default(null),
  })
  .strict()
  .superRefine(({ category, mealDetails }, ctx) => {
    if (
      (mealDetails && !isExpenseMealCategory(category)) ||
      (mealDetails?.customerPartyId && category !== "MEALS_CLIENT_ENTERTAINMENT")
    ) {
      ctx.addIssue({ code: "custom", path: ["mealDetails"], message: "Invalid meal details" });
    }
  });

/** Deterministic completeness check applied before a draft can be submitted. */
export const SubmitExpenseClaimDraftSchema = ExpenseClaimDraftSchema.superRefine((draft, ctx) => {
  const required = (path: string, value: unknown, message = "Required") => {
    if (!value) {
      ctx.addIssue({ code: "custom", message, path: [path] });
    }
  };
  required("merchant", draft.merchant);
  required("expenseDate", draft.expenseDate);
  required("amountCents", draft.amountCents);
  required("category", draft.category);
  required("purpose", draft.purpose);
  required(
    "paidPersonally",
    draft.paidPersonally,
    "Claims cover money you paid yourself. Record supplier bills in Purchasing."
  );
});

export const ExpenseClaimStatusSchema = z.enum([
  "DRAFT",
  "SUBMITTED",
  "RETURNED",
  "APPROVED",
  "REJECTED",
  "WITHDRAWN",
]);

export const ExpenseClaimReceiptSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  mediaType: z.string(),
  size: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  addedAt: utcInstantSchema,
});

export const ExpenseClaimAllocationLabelSchema = z.object({
  type: z.string(),
  values: z.array(z.string()),
});

/** Active cost dimensions an employee can choose from. Configuration stays in Settings. */
export const ExpenseClaimAllocationOptionSchema = z.object({
  typeId: z.string(),
  name: z.string(),
  required: z.boolean(),
  allowMultiple: z.boolean(),
  values: z.array(z.object({ id: z.string(), name: z.string() })),
});
export const ExpenseClaimLimitSchema = z
  .object({ currency: ExpenseClaimCurrencySchema, amountCents: ExpenseClaimAmountSchema })
  .strict();

/** What the claim form needs to know about the workspace. */
export const ExpenseClaimOptionsSchema = z.object({
  allocations: z.array(ExpenseClaimAllocationOptionSchema),
  /** Claims above the limit of their currency need a reason. */
  limits: z.array(ExpenseClaimLimitSchema),
  /** Whether receipts can be read automatically. Manual entry never depends on it. */
  receiptReading: z.boolean(),
  requireMealParticipants: z.boolean().optional(),
});

export const ExpenseClaimExceptionCodeSchema = z.enum(["MISSING_RECEIPT", "OVER_LIMIT"]);

/** A policy exception found at submission, with the employee's reason. */
export const ExpenseClaimExceptionSchema = z.object({
  code: ExpenseClaimExceptionCodeSchema,
  reason: z.string(),
  limitCents: ExpenseClaimAmountSchema.nullable(),
});

/** Immutable copy of exactly what the employee submitted. */
export const ExpenseClaimSubmissionSchema = z.object({
  number: z.number().int().positive(),
  version: z.number().int().positive(),
  submittedAt: utcInstantSchema,
  facts: z.object({
    merchant: z.string(),
    expenseDate: localDateSchema,
    amountCents: ExpenseClaimAmountSchema,
    currency: z.string(),
    category: ExpenseClaimCategorySchema,
    purpose: z.string(),
    mealDetails: ExpenseMealDetailsSchema.optional(),
    allocation: z.array(EntityDimensionAssignmentSchema),
    missingReceiptReason: z.string().nullable(),
  }),
  allocationLabels: z.array(ExpenseClaimAllocationLabelSchema),
  receipts: z.array(ExpenseClaimReceiptSchema),
  exceptions: z.array(ExpenseClaimExceptionSchema).default([]),
});

export const ExpenseClaimEventSchema = z.object({
  action: z.enum(["SUBMIT", "RECALL", "WITHDRAW", "APPROVE", "RETURN", "REJECT", "REOPEN"]),
  version: z.number().int().positive(),
  at: utcInstantSchema,
  note: z.string().nullable(),
  /** The reviewer or bookkeeper who acted, when they have a staff profile. */
  actorName: z.string().nullable().default(null),
  acceptedExceptions: z.array(ExpenseClaimExceptionCodeSchema).default([]),
});

/** Evidence of a payment made outside Corely. Recording it moves no money. */
export const ExpenseClaimReimbursementSchema = z.object({
  id: z.string().uuid(),
  /** The approved submission this payment covered when it was recorded. */
  submissionNumber: z.number().int().positive().optional(),
  amountCents: ExpenseClaimAmountSchema,
  currency: z.string(),
  paidOn: localDateSchema,
  reference: z.string(),
  method: PaymentEvidenceMethodSchema.optional(),
  note: z.string().nullable(),
  recordedAt: utcInstantSchema,
  recordedByName: z.string().nullable(),
  recordedByUserId: z.string().optional(),
  voided: z
    .object({ at: utcInstantSchema, reason: z.string(), byName: z.string().nullable() })
    .nullable(),
});

/** OPEN: nothing paid back yet. EXCEEDED: a correction left the claim below what was paid. */
export const ExpenseClaimReimbursementStateSchema = z.enum(["OPEN", "PARTIAL", "PAID", "EXCEEDED"]);
/** CHANGED: exported before, and something new waits for the next export. */
export const ExpenseClaimExportStateSchema = z.enum(["NOT_EXPORTED", "EXPORTED", "CHANGED"]);

const bookkeeping = z.object({
  reimbursementState: ExpenseClaimReimbursementStateSchema,
  currency: z.string(),
  reimbursedCents: z.number().int(),
  /** Negative when more was paid back than the claim now covers. */
  outstandingCents: z.number().int(),
  reimbursements: z.array(ExpenseClaimReimbursementSchema),
  /** Only for bookkeepers. */
  exportState: ExpenseClaimExportStateSchema.nullable(),
  exports: z.array(
    z.object({ batchId: z.string().uuid(), number: z.number().int(), at: utcInstantSchema })
  ),
});

const actions = z.object({
  canEdit: z.boolean(),
  canSubmit: z.boolean(),
  canRecall: z.boolean(),
  canWithdraw: z.boolean(),
  canDecide: z.boolean(),
  canReimburse: z.boolean(),
  canVoidReimbursement: z.boolean(),
  canReopen: z.boolean(),
});

export const ExpenseClaimSchema = z.object({
  id: z.string().uuid(),
  status: ExpenseClaimStatusSchema,
  version: z.number().int().positive(),
  isOwn: z.boolean(),
  employeeName: z.string(),
  createdAt: utcInstantSchema,
  updatedAt: utcInstantSchema,
  /** Working copy, returned only to the claimant. Reviewers see submissions. */
  draft: ExpenseClaimDraftSchema.nullable(),
  receipts: z.array(ExpenseClaimReceiptSchema),
  submissions: z.array(ExpenseClaimSubmissionSchema),
  history: z.array(ExpenseClaimEventSchema),
  /** Who the claim waits for. `available` is false once that person can no longer review. */
  reviewer: z.object({ name: z.string().nullable(), available: z.boolean() }).nullable(),
  /** Present once the claim was approved, for its employee and for bookkeepers. */
  bookkeeping: bookkeeping.nullable(),
  actions,
});

export const ExpenseClaimSummarySchema = z.object({
  id: z.string().uuid(),
  status: ExpenseClaimStatusSchema,
  employeeName: z.string(),
  merchant: z.string(),
  expenseDate: localDateSchema.nullable(),
  amountCents: z.number().int().nullable(),
  currency: z.string(),
  submittedAt: utcInstantSchema.nullable(),
  updatedAt: utcInstantSchema,
  reimbursementState: ExpenseClaimReimbursementStateSchema.nullable(),
  exportState: ExpenseClaimExportStateSchema.nullable(),
});
export const ExpenseClaimAccessSchema = z.object({
  canSubmit: z.boolean(),
  canReview: z.boolean(),
  canConfigure: z.boolean(),
  canBookkeep: z.boolean(),
});
export const ExpenseClaimPageSchema = z.object({
  items: z.array(ExpenseClaimSummarySchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  access: ExpenseClaimAccessSchema,
});
export const ExpenseClaimListQuerySchema = z.object({
  view: z.enum(["own", "review", "bookkeeping"]).default("own"),
  /** Bookkeeping work that is still open. */
  open: z.enum(["reimbursement", "export"]).optional(),
  status: ExpenseClaimStatusSchema.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(25).optional(),
});

export const CreateExpenseClaimSchema = z.object({ draft: ExpenseClaimDraftSchema }).strict();
export const ExpenseClaimVersionSchema = z
  .object({ version: z.number().int().positive() })
  .strict();
export const UpdateExpenseClaimSchema = ExpenseClaimVersionSchema.extend({
  draft: ExpenseClaimDraftSchema,
});
export const ExpenseClaimReceiptMediaTypeSchema = z.enum([
  "application/pdf",
  "image/png",
  "image/jpeg",
]);
export const AddExpenseClaimReceiptSchema = ExpenseClaimVersionSchema.extend({
  name: z.string().trim().min(1).max(160),
  mediaType: ExpenseClaimReceiptMediaTypeSchema,
  base64: z
    .string()
    .min(4)
    .max(Math.ceil(MAX_EXPENSE_CLAIM_RECEIPT_BYTES / 3) * 4),
});

export const DecideExpenseClaimSchema = ExpenseClaimVersionSchema.extend({
  decision: z.enum(["APPROVE", "RETURN", "REJECT"]),
  note: z.string().trim().max(1000).nullable().default(null),
  /** Every exception of the current submission the reviewer knowingly accepts. */
  acceptedExceptions: z.array(ExpenseClaimExceptionCodeSchema).max(2).default([]),
}).superRefine(({ decision, note }, ctx) => {
  if (decision !== "APPROVE" && !note) {
    ctx.addIssue({ code: "custom", message: "Explain the decision", path: ["note"] });
  }
});

export const RecordExpenseClaimReimbursementSchema = ExpenseClaimVersionSchema.extend({
  amountCents: ExpenseClaimAmountSchema,
  paidOn: localDateSchema,
  /** For example the bank transfer or payroll run. */
  reference: z.string().trim().min(1).max(160),
  method: PaymentEvidenceMethodSchema.optional(),
  note: z.string().trim().max(500).nullable().default(null),
});
export const ExpenseClaimReasonSchema = ExpenseClaimVersionSchema.extend({
  reason: z.string().trim().min(1).max(1000),
});

/** Machine-readable reasons shown next to the claim instead of a generic failure. */
export const ExpenseClaimReceiptRequiredCode = "EXPENSE_CLAIM_RECEIPT_REQUIRED";
export const ExpenseClaimFutureDateCode = "EXPENSE_CLAIM_FUTURE_DATE";
export const ExpenseClaimAllocationCode = "EXPENSE_CLAIM_ALLOCATION_INVALID";

export const ExpenseClaimRoutingMissingCode = "EXPENSE_CLAIM_ROUTING_MISSING";
export const ExpenseClaimOverLimitCode = "EXPENSE_CLAIM_OVER_LIMIT";
export const ExpenseClaimExceptionsCode = "EXPENSE_CLAIM_EXCEPTIONS_NOT_ACCEPTED";

export const ExpenseClaimReimbursementExceedsCode = "EXPENSE_CLAIM_REIMBURSEMENT_EXCEEDS";
export const ExpenseClaimReimbursementDuplicateCode = "EXPENSE_CLAIM_REIMBURSEMENT_DUPLICATE";
export const ExpenseClaimCurrencyLockedCode = "EXPENSE_CLAIM_CURRENCY_LOCKED";

export type ExpenseClaimReimbursement = z.infer<typeof ExpenseClaimReimbursementSchema>;
export type ExpenseClaimReimbursementState = z.infer<typeof ExpenseClaimReimbursementStateSchema>;
export type ExpenseClaimExportState = z.infer<typeof ExpenseClaimExportStateSchema>;
export type RecordExpenseClaimReimbursement = z.infer<typeof RecordExpenseClaimReimbursementSchema>;
export type ExpenseClaimCategory = z.infer<typeof ExpenseClaimCategorySchema>;
export type ExpenseClaimDraft = z.infer<typeof ExpenseClaimDraftSchema>;
export type ExpenseClaimStatus = z.infer<typeof ExpenseClaimStatusSchema>;
export type ExpenseClaimReceipt = z.infer<typeof ExpenseClaimReceiptSchema>;
export type ExpenseClaimAllocationLabel = z.infer<typeof ExpenseClaimAllocationLabelSchema>;
export type ExpenseClaimAllocationOption = z.infer<typeof ExpenseClaimAllocationOptionSchema>;
export type ExpenseClaimOptions = z.infer<typeof ExpenseClaimOptionsSchema>;
export type ExpenseClaimSubmission = z.infer<typeof ExpenseClaimSubmissionSchema>;
export type ExpenseClaimException = z.infer<typeof ExpenseClaimExceptionSchema>;
export type ExpenseClaimExceptionCode = z.infer<typeof ExpenseClaimExceptionCodeSchema>;
export type ExpenseClaimLimit = z.infer<typeof ExpenseClaimLimitSchema>;
export type DecideExpenseClaim = z.infer<typeof DecideExpenseClaimSchema>;
export type ExpenseClaimEvent = z.infer<typeof ExpenseClaimEventSchema>;
export type ExpenseClaim = z.infer<typeof ExpenseClaimSchema>;
export type ExpenseClaimSummary = z.infer<typeof ExpenseClaimSummarySchema>;
export type ExpenseClaimPage = z.infer<typeof ExpenseClaimPageSchema>;
export type ExpenseClaimAccess = z.infer<typeof ExpenseClaimAccessSchema>;
export type ExpenseClaimListQuery = z.infer<typeof ExpenseClaimListQuerySchema>;
export type AddExpenseClaimReceipt = z.infer<typeof AddExpenseClaimReceiptSchema>;
