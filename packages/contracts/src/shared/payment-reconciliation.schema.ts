import { z } from "zod";
import { localDateSchema, utcInstantSchema } from "./local-date.schema";
import { PaymentBatchSourceSchema } from "./payment-batch.schema";
import { PaymentEvidenceMethodSchema } from "./payment-evidence-method.schema";
import { UploadExpenseReceiptSchema } from "../expenses/expense-receipt-email.schema";
import { FinanceDocumentFileSchema } from "../documents/finance-document-file.schema";

export const PaymentReconciliationStateSchema = z.enum([
  "OPEN",
  "SENT",
  "SCHEDULED",
  "INITIATED",
  "PARTIAL",
  "SETTLED",
  "FAILED",
  "REVERSED",
  "REOPENED",
  "CLOSED",
]);
export const PaymentReconciliationOwnerClosureSchema = z.enum(["VOIDED", "REJECTED", "WITHDRAWN"]);
export const PaymentReconciliationEvidenceSchema = z.object({
  id: z.string(),
  amountMinor: z.number().safe().int().positive(),
  currency: z.string(),
  paidOn: localDateSchema,
  reversedAt: utcInstantSchema.nullable(),
  reversalReason: z.string().nullable(),
  method: PaymentEvidenceMethodSchema.nullable().optional(),
  reference: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  recordedAt: utcInstantSchema.optional(),
  recordedByUserId: z.string().nullable().optional(),
  recordedByName: z.string().nullable().optional(),
  documents: z.array(FinanceDocumentFileSchema).optional(),
});
export const PaymentReconciliationCreditVerificationSchema = z.enum([
  "UNRECORDED",
  "PARTIAL",
  "MATCHED",
  "MISMATCHED",
  "REVERSED",
]);
export const PaymentReconciliationLineSchema = z.object({
  source: PaymentBatchSourceSchema,
  revision: z.string(),
  payee: z.string().nullable(),
  documentRef: z.string(),
  currency: z.string(),
  scale: z.number().int().min(0).max(3),
  outstandingMinor: z.number().int().safe().nonnegative(),
  settledMinor: z.number().int().safe().nonnegative(),
  state: PaymentReconciliationStateSchema,
  ownerClosure: PaymentReconciliationOwnerClosureSchema.nullable().optional(),
  canConfirm: z.boolean(),
  canSchedule: z.boolean(),
  scheduledOn: localDateSchema.nullable(),
  initiatedOn: localDateSchema.nullable(),
  failureReason: z.string().nullable(),
  creditVerification: PaymentReconciliationCreditVerificationSchema.nullable(),
  evidence: z.array(PaymentReconciliationEvidenceSchema),
});
const sourceCommand = z.object({
  source: PaymentBatchSourceSchema,
  revision: z.string().min(1).max(128),
});
const reference = z.string().trim().min(1).max(150);
const reason = z.string().trim().min(1).max(500);
export const ConfirmPaymentReconciliationSchema = sourceCommand.extend({
  action: z.literal("CONFIRM"),
  date: localDateSchema,
  reference,
  amountMinor: z.number().int().safe().positive(),
  currency: z.string().regex(/^[A-Za-z]{3}$/),
});
export const PaymentSupportingFileSchema = UploadExpenseReceiptSchema.omit({
  idempotencyKey: true,
});
export const PaymentEvidenceDownloadSchema = z.object({
  url: z
    .string()
    .url()
    .refine((value) => /^https?:\/\//i.test(value)),
});
export const PaymentReconciliationActionSchema = z.discriminatedUnion("action", [
  sourceCommand.extend({ action: z.literal("SCHEDULE"), date: localDateSchema, reference }),
  sourceCommand.extend({ action: z.literal("INITIATE"), date: localDateSchema, reference }),
  sourceCommand.extend({ action: z.literal("FAIL"), reason }),
  ConfirmPaymentReconciliationSchema.extend({
    method: PaymentEvidenceMethodSchema.optional(),
    note: z.string().trim().max(500).optional(),
    supportingFile: PaymentSupportingFileSchema.optional(),
  }),
  sourceCommand.extend({
    action: z.literal("REVERSE"),
    evidenceId: z.string().trim().min(1).max(150),
    reason: reason.max(300),
  }),
]);
export const ReconcilePaymentBatchSchema = z
  .object({
    version: z.number().int().positive(),
    actions: z.array(PaymentReconciliationActionSchema).min(1).max(50),
  })
  .superRefine(({ actions }, ctx) => {
    const keys = new Set(actions.map(({ source }) => `${source.kind}:${source.id}`));
    if (keys.size < actions.length) {
      ctx.addIssue({ code: "custom", path: ["actions"], message: "Choose one action per item." });
    }
  });
export const PaymentBatchReconciliationSchema = z.object({
  batchId: z.string().uuid(),
  version: z.number().int().positive(),
  cancelled: z.boolean(),
  cancellationReason: z.string().nullable().optional(),
  evidenceDocumentsAvailable: z.boolean().optional(),
  deliveredAt: utcInstantSchema.nullable(),
  lines: z.array(PaymentReconciliationLineSchema),
});
export const PaymentReconciliationResultSchema = z.object({
  results: z.array(
    z.object({
      source: PaymentBatchSourceSchema,
      outcome: z.enum(["RECORDED", "REPLAYED", "REJECTED"]),
      error: z.string().nullable(),
      reason: z.enum(["STALE", "UNRESOLVED"]).nullable().optional(),
    })
  ),
});
export const PaymentBatchHandoffDeliveredSchema = z.object({
  workspaceId: z.string().min(1),
  batchId: z.string().uuid(),
  version: z.number().int().positive(),
  deliveredAt: utcInstantSchema,
  deliveryId: z.string().min(1),
});

export type PaymentReconciliationEvidence = z.infer<typeof PaymentReconciliationEvidenceSchema>;
export type PaymentReconciliationLine = z.infer<typeof PaymentReconciliationLineSchema>;
export type PaymentReconciliationAction = z.infer<typeof PaymentReconciliationActionSchema>;
export type ReconcilePaymentBatch = z.infer<typeof ReconcilePaymentBatchSchema>;
export type PaymentBatchReconciliation = z.infer<typeof PaymentBatchReconciliationSchema>;
export type PaymentReconciliationResult = z.infer<typeof PaymentReconciliationResultSchema>;
export type PaymentBatchHandoffDelivered = z.infer<typeof PaymentBatchHandoffDeliveredSchema>;
