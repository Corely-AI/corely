import { z } from "zod";
import { localDateSchema } from "./local-date.schema";
import { SpendHoldReasonSchema } from "./spend-safety.schema";

export const PaymentBatchSourceKindSchema = z.enum(["BILL", "CLAIM"]);
export const PaymentBatchSourceSchema = z
  .object({
    kind: PaymentBatchSourceKindSchema,
    id: z.string().trim().min(1).max(128),
  })
  .strict();

const revision = z.string().regex(/^[0-9a-f]{64}$/);
export const PaymentBatchSelectionSchema = z
  .object({
    source: PaymentBatchSourceSchema,
    revision,
  })
  .strict();

const MAX_PAYMENT_BATCH_LINES = 30;
const selection = z
  .array(PaymentBatchSelectionSchema)
  .max(MAX_PAYMENT_BATCH_LINES)
  .refine(
    (lines) =>
      new Set(lines.map(({ source }) => `${source.kind}:${source.id}`)).size === lines.length,
    "Choose each source once"
  );

export const PaymentBatchPreviewInputSchema = z
  .object({
    sources: z.array(PaymentBatchSourceSchema).min(1).max(MAX_PAYMENT_BATCH_LINES),
    batchId: z.string().uuid().optional(),
  })
  .strict()
  .refine(
    ({ sources }) =>
      new Set(sources.map(({ kind, id }) => `${kind}:${id}`)).size === sources.length,
    "Choose each source once"
  );

export const CreatePaymentBatchSchema = z
  .object({ lines: selection.refine((lines) => lines.length > 0, "Choose at least one source") })
  .strict();
export const UpdatePaymentBatchSchema = z
  .object({
    version: z.number().int().positive(),
    lines: selection,
  })
  .strict();
export const ReopenPaymentBatchSchema = z.object({ version: z.number().int().positive() }).strict();
export const CancelPaymentBatchSchema = z
  .object({
    version: z.number().int().positive(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export const PaymentBatchCandidateQuerySchema = z.object({
  source: PaymentBatchSourceKindSchema,
  cursor: z.string().min(1).max(128).optional(),
});
export const PaymentBatchHistoryQuerySchema = z.object({ cursor: z.string().uuid().optional() });

const amount = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const currency = z.string().regex(/^[A-Z]{3}$/);
const scale = z.number().int().min(0).max(4);
const state = z.enum(["READY", "HELD", "RESERVED", "INELIGIBLE", "STALE"]);
const holdReason = z.enum([
  "SPEND_HOLD",
  "CHECK_UNAVAILABLE",
  "NOT_APPROVED",
  "NO_BALANCE",
  "INVALID_CURRENCY",
  "MISSING_PAYEE",
  "RESERVED",
  "STALE",
  "SOURCE_UNAVAILABLE",
]);

export const PaymentBatchLineSchema = z.object({
  source: PaymentBatchSourceSchema,
  revision: revision.nullable(),
  payee: z.string().nullable(),
  documentRef: z.string().nullable(),
  amountMinor: amount.nullable(),
  currency: currency.nullable(),
  scale: scale.nullable(),
  dueDate: localDateSchema.nullable(),
  state,
  holdReason: holdReason.nullable(),
  spendReasons: z.array(SpendHoldReasonSchema),
});

export const PaymentBatchSubtotalSchema = z.object({ currency, amountMinor: amount, scale });
export const PaymentBatchPreviewSchema = z.object({
  lines: z.array(PaymentBatchLineSchema),
  subtotals: z.array(PaymentBatchSubtotalSchema),
});

export const PaymentBatchCandidatesSchema = z.object({
  items: z.array(PaymentBatchLineSchema),
  nextCursor: z.string().nullable(),
});

export const PaymentBatchManifestSchema = z.object({
  id: z.string().uuid(),
  version: z.number().int().positive(),
  status: z.enum(["DRAFT", "CANCELLED"]),
  createdBy: z.string(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  cancellation: z
    .object({ at: z.string().datetime(), actorId: z.string(), reason: z.string() })
    .nullable(),
  lines: selection,
  sourceKinds: z.array(PaymentBatchSourceKindSchema).min(1),
});

const batchSummary = PaymentBatchManifestSchema.omit({ lines: true });
export const PaymentBatchHistorySchema = z.object({
  items: z.array(batchSummary.extend({ lineCount: z.number().int().nonnegative() })),
  nextCursor: z.string().uuid().nullable(),
  availableSources: z.array(PaymentBatchSourceKindSchema),
});
export const PaymentBatchDetailSchema = PaymentBatchPreviewSchema.extend({
  manifest: PaymentBatchManifestSchema,
  availableSources: z.array(PaymentBatchSourceKindSchema),
});

export type PaymentBatchSource = z.infer<typeof PaymentBatchSourceSchema>;
export type PaymentBatchSourceKind = z.infer<typeof PaymentBatchSourceKindSchema>;
export type PaymentBatchSelection = z.infer<typeof PaymentBatchSelectionSchema>;
export type PaymentBatchLine = z.infer<typeof PaymentBatchLineSchema>;
export type PaymentBatchPreview = z.infer<typeof PaymentBatchPreviewSchema>;
export type PaymentBatchManifest = z.infer<typeof PaymentBatchManifestSchema>;
export type PaymentBatchDetail = z.infer<typeof PaymentBatchDetailSchema>;
export type PaymentBatchHistory = z.infer<typeof PaymentBatchHistorySchema>;
export type CancelPaymentBatch = z.infer<typeof CancelPaymentBatchSchema>;
