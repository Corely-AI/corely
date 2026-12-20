import { z } from "zod";
import { CrmAudienceSummarySchema } from "./audience.schema";

/** Merge fields a batch message may use, written as {{name}} or {{name|fallback}}. */
export const crmMailMergeFields = [
  "firstName",
  "lastName",
  "displayName",
  "email",
  "companyName",
  "unsubscribeUrl",
] as const;
export type CrmMailMergeField = (typeof crmMailMergeFields)[number];

export const CrmMailBatchStatusSchema = z.enum([
  "DRAFT",
  "APPROVED",
  "SENDING",
  "COMPLETED",
  "CANCELED",
]);
export type CrmMailBatchStatus = z.infer<typeof CrmMailBatchStatusSchema>;

export const CrmMailBatchRecipientStatusSchema = z.enum([
  "PENDING",
  "SENDING",
  "SENT",
  "DELIVERED",
  "FAILED",
  "BOUNCED",
  "COMPLAINED",
  "UNSUBSCRIBED",
  "SKIPPED_SUPPRESSED",
  "SKIPPED_NOT_PERMITTED",
  "SKIPPED_NO_EMAIL",
  "CANCELED",
]);
export type CrmMailBatchRecipientStatus = z.infer<typeof CrmMailBatchRecipientStatusSchema>;

export const CrmMailBatchCountsSchema = z.object({
  recipients: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
  sent: z.number().int().nonnegative(),
  delivered: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  bounced: z.number().int().nonnegative(),
  complained: z.number().int().nonnegative(),
  unsubscribed: z.number().int().nonnegative(),
  skippedSuppressed: z.number().int().nonnegative(),
  skippedNotPermitted: z.number().int().nonnegative(),
  skippedNoEmail: z.number().int().nonnegative(),
  canceled: z.number().int().nonnegative(),
});
export type CrmMailBatchCounts = z.infer<typeof CrmMailBatchCountsSchema>;

export const CrmMailBatchSchema = z.object({
  id: z.string(),
  mailboxId: z.string(),
  segmentId: z.string(),
  segmentName: z.string().nullable(),
  subject: z.string(),
  text: z.string().nullable(),
  html: z.string().nullable(),
  status: CrmMailBatchStatusSchema,
  ratePerMinute: z.number().int().positive(),
  counts: CrmMailBatchCountsSchema,
  createdByUserId: z.string(),
  approvedByUserId: z.string().nullable(),
  approvedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CrmMailBatch = z.infer<typeof CrmMailBatchSchema>;

export const CrmMailBatchListSchema = z.object({ items: z.array(CrmMailBatchSchema).max(100) });
export type CrmMailBatchList = z.infer<typeof CrmMailBatchListSchema>;

const subjectSchema = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .refine((value) => !/[\r\n]/.test(value), "Subject must be one line");

export const CreateCrmMailBatchSchema = z
  .object({
    mailboxId: z.string().min(1),
    segmentId: z.string().min(1),
    subject: subjectSchema,
    text: z.string().max(32768).optional(),
    html: z.string().max(65536).optional(),
    /** Messages sent per minute. */
    ratePerMinute: z.number().int().min(1).max(120).default(30),
    idempotencyKey: z.string().min(1).max(200),
  })
  .strict()
  .refine((input) => Boolean(input.text?.trim() || input.html?.trim()), {
    message: "Write the message as text or HTML",
    path: ["text"],
  });
export type CreateCrmMailBatch = z.infer<typeof CreateCrmMailBatchSchema>;
export type CreateCrmMailBatchInput = z.input<typeof CreateCrmMailBatchSchema>;

export const PreviewCrmMailBatchSchema = z
  .object({
    /** Render for this contact instead of the first contact who may be emailed. */
    partyId: z.string().min(1).optional(),
  })
  .strict();
export type PreviewCrmMailBatch = z.infer<typeof PreviewCrmMailBatchSchema>;

export const CrmMailBatchPreviewSchema = z.object({
  batch: CrmMailBatchSchema,
  audience: CrmAudienceSummarySchema,
  audienceFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  /** One rendered message, or null when nobody in the segment may be emailed. */
  sample: z
    .object({
      partyId: z.string(),
      to: z.string(),
      subject: z.string(),
      text: z.string().nullable(),
      html: z.string().nullable(),
    })
    .nullable(),
});
export type CrmMailBatchPreview = z.infer<typeof CrmMailBatchPreviewSchema>;

export const SendCrmMailBatchSchema = z
  .object({
    approved: z.literal(true),
    /** Identifies the contacts, addresses, and eligibility reviewed in the preview. */
    audienceFingerprint: CrmMailBatchPreviewSchema.shape.audienceFingerprint,
    idempotencyKey: z.string().min(1).max(200),
  })
  .strict();
export type SendCrmMailBatch = z.infer<typeof SendCrmMailBatchSchema>;

export const CancelCrmMailBatchSchema = z
  .object({ idempotencyKey: z.string().min(1).max(200) })
  .strict();
export type CancelCrmMailBatch = z.infer<typeof CancelCrmMailBatchSchema>;

/** Outbox payload that sends the next slice of an approved batch. */
export const CrmMailBatchDispatchSchema = z.object({
  workspaceId: z.string().min(1),
  batchId: z.string().min(1),
});
export type CrmMailBatchDispatch = z.infer<typeof CrmMailBatchDispatchSchema>;

/** Recorded lifecycle fact for a batch or the audience controls. */
export const CrmAudienceFactSchema = z.object({
  workspaceId: z.string().nullable(),
  userId: z.string().nullable(),
  entityId: z.string(),
});
