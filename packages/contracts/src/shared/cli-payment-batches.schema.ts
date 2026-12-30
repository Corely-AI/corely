import { z } from "zod";
import { localDateSchema, utcInstantSchema } from "./local-date.schema";
import {
  PaymentBatchLineSchema,
  PaymentBatchPreviewSchema,
  PaymentBatchSelectionSchema,
  PaymentBatchSourceKindSchema,
  PaymentBatchSourceSchema,
} from "./payment-batch.schema";
import {
  ConfirmPaymentReconciliationSchema,
  PaymentReconciliationLineSchema,
  ReconcilePaymentBatchSchema,
} from "./payment-reconciliation.schema";

const draft = z.object({
  id: z.string().uuid(),
  version: z.number().int().positive(),
  status: z.enum(["DRAFT", "CANCELLED"]),
  createdAt: utcInstantSchema,
  updatedAt: utcInstantSchema,
});
export const CliPaymentBatchListSchema = z.object({
  items: z.array(draft.extend({ lineCount: z.number().int().nonnegative() })),
  nextCursor: z.string().nullable(),
  availableSources: z.array(PaymentBatchSourceKindSchema),
});
export const CliPaymentBatchLineSchema = PaymentBatchLineSchema.pick({
  source: true,
  revision: true,
  state: true,
  holdReason: true,
  spendReasons: true,
  amountMinor: true,
  currency: true,
  scale: true,
});
export const CliPaymentBatchPreviewSchema = z.object({
  lines: z.array(CliPaymentBatchLineSchema),
  subtotals: PaymentBatchPreviewSchema.shape.subtotals,
});
export const CliPaymentBatchDraftSchema = CliPaymentBatchPreviewSchema.extend({
  manifest: draft.extend({ lines: z.array(PaymentBatchSelectionSchema) }),
  backofficePath: z.string().startsWith("/finance/payment-batches/"),
});
export const CliPaymentReconciliationLineSchema = PaymentReconciliationLineSchema.pick({
  source: true,
  revision: true,
  currency: true,
  scale: true,
  outstandingMinor: true,
  settledMinor: true,
  state: true,
  canConfirm: true,
  scheduledOn: true,
  initiatedOn: true,
  creditVerification: true,
}).extend({
  hasReversal: z.boolean(),
});
export const CliPaymentBatchDetailSchema = CliPaymentBatchDraftSchema.extend({
  review: z.object({
    status: z.enum([
      "UNAVAILABLE",
      "NONE",
      "PENDING",
      "APPROVED",
      "RETURNED",
      "REJECTED",
      "WITHDRAWN",
    ]),
  }),
  delivery: z.object({
    status: z.enum([
      "UNAVAILABLE",
      "NONE",
      "QUEUED",
      "DISPATCHING",
      "DELIVERED",
      "FAILED",
      "UNCERTAIN",
    ]),
    deliveredAt: utcInstantSchema.nullable(),
  }),
  latestConfirmationDate: localDateSchema.optional(),
  reconciliation: z.object({ lines: z.array(CliPaymentReconciliationLineSchema) }),
});
export const CliConfirmPaymentBatchSchema = z
  .object({
    version: z.number(),
    actions: z.array(ConfirmPaymentReconciliationSchema.strict()).min(1).max(50),
  })
  .strict()
  .pipe(ReconcilePaymentBatchSchema);
export const CliPaymentEvidenceResultSchema = z.object({
  results: z.array(
    z.discriminatedUnion("outcome", [
      z.object({
        source: PaymentBatchSourceSchema,
        outcome: z.literal("RECORDED"),
        reason: z.null(),
      }),
      z.object({
        source: PaymentBatchSourceSchema,
        outcome: z.literal("REPLAYED"),
        reason: z.null(),
      }),
      z.object({
        source: PaymentBatchSourceSchema,
        outcome: z.literal("REJECTED"),
        reason: z.enum(["STALE", "UNRESOLVED"]),
      }),
    ])
  ),
});
