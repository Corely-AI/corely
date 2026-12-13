import { z } from "zod";
import { localDateSchema, utcInstantSchema } from "../shared/local-date.schema";
import {
  ExpenseClaimAllocationLabelSchema,
  ExpenseClaimCategorySchema,
  ExpenseClaimReceiptSchema,
} from "./expense-claim.schema";

/**
 * Bookkeeping export of approved claims and their reimbursements (#344). A batch never changes.
 * A later correction is exported as a reversal of the earlier line plus a new line, so adding up
 * all lines of all batches always gives the current total.
 */
export const ExpenseClaimExportLineTypeSchema = z.enum([
  "CLAIM",
  "CLAIM_REVERSAL",
  "REIMBURSEMENT",
  "REIMBURSEMENT_REVERSAL",
]);

export const ExpenseClaimExportLineSchema = z.object({
  id: z.string().uuid(),
  number: z.number().int().positive(),
  type: ExpenseClaimExportLineTypeSchema,
  claimId: z.string().uuid(),
  submissionNumber: z.number().int().positive(),
  employeeName: z.string(),
  /** Signed minor units. Reversals carry the opposite sign of the line they reverse. */
  amountCents: z.number().int(),
  currency: z.string(),
  merchant: z.string(),
  expenseDate: localDateSchema,
  category: ExpenseClaimCategorySchema,
  purpose: z.string(),
  allocationLabels: z.array(ExpenseClaimAllocationLabelSchema),
  receipts: z.array(ExpenseClaimReceiptSchema),
  missingReceiptReason: z.string().nullable(),
  approvedAt: utcInstantSchema.nullable(),
  approvedByName: z.string().nullable(),
  reimbursementId: z.string().uuid().nullable(),
  paidOn: localDateSchema.nullable(),
  reference: z.string().nullable(),
  reversesLineId: z.string().uuid().nullable(),
  reversesBatchNumber: z.number().int().positive().nullable(),
});

const total = z.object({
  currency: z.string(),
  claimsCents: z.number().int(),
  reimbursementsCents: z.number().int(),
});

export const ExpenseClaimExportSummarySchema = z.object({
  id: z.string().uuid(),
  /** Consecutive within the workspace. */
  number: z.number().int().positive(),
  schemaVersion: z.literal(1),
  createdAt: utcInstantSchema,
  createdByName: z.string().nullable(),
  lineCount: z.number().int().positive(),
  claimCount: z.number().int().positive(),
  totals: z.array(total),
});
export const ExpenseClaimExportSchema = ExpenseClaimExportSummarySchema.extend({
  lines: z.array(ExpenseClaimExportLineSchema),
});

export const ExpenseClaimExportsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});
export const ExpenseClaimExportsSchema = z.object({
  /** Claims with something to export. One batch takes up to `batchSize` of them. */
  pendingClaims: z.number().int().nonnegative(),
  batchSize: z.number().int().positive(),
  items: z.array(ExpenseClaimExportSummarySchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
});
export const ExpenseClaimExportFileSchema = z.object({ fileName: z.string(), csv: z.string() });
export const ExpenseClaimExportEmptyCode = "EXPENSE_CLAIM_EXPORT_EMPTY";

export type ExpenseClaimExportLine = z.infer<typeof ExpenseClaimExportLineSchema>;
export type ExpenseClaimExportLineType = z.infer<typeof ExpenseClaimExportLineTypeSchema>;
export type ExpenseClaimExport = z.infer<typeof ExpenseClaimExportSchema>;
export type ExpenseClaimExportSummary = z.infer<typeof ExpenseClaimExportSummarySchema>;
export type ExpenseClaimExports = z.infer<typeof ExpenseClaimExportsSchema>;
