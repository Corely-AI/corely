import { z } from "zod";

export const SupportEmailReceiptStatusSchema = z.enum([
  "PENDING",
  "PAUSED",
  "FAILED",
  "QUARANTINED",
  "APPLIED",
  "DISMISSED",
]);
export const SupportEmailIntakeReasonSchema = z.enum([
  "PROVIDER_UNAVAILABLE",
  "INTAKE_PAUSED",
  "PROCESSING_STALLED",
  "SENDER_UNVERIFIED",
  "AUTOMATED_MESSAGE",
  "SPAM_CLASSIFIED",
  "THREAD_UNRESOLVED",
  "THREAD_AMBIGUOUS",
  "THREAD_REFERENCES_EXCEEDED",
  "SENDER_MISMATCH",
  "MESSAGE_ID_COLLISION",
  "ATTACHMENT_UNAVAILABLE",
  "ATTACHMENT_SKIPPED",
]);
export type SupportEmailIntakeReason = z.infer<typeof SupportEmailIntakeReasonSchema>;

const SupportEmailContactSchema = z.object({
  email: z.string().email(),
  name: z.string().optional(),
});

export const SupportEmailReviewReceiptSchema = z.object({
  id: z.string().uuid(),
  revision: z.number().int().nonnegative(),
  status: SupportEmailReceiptStatusSchema,
  reason: SupportEmailIntakeReasonSchema.nullable(),
  receivedAt: z.string().datetime(),
  message: z
    .object({
      from: SupportEmailContactSchema.nullable(),
      sentAt: z.string().datetime(),
      subject: z.string(),
      excerpt: z.string(),
      senderVerified: z.boolean(),
    })
    .nullable(),
});
export const SupportEmailReviewListSchema = z.object({
  items: z.array(SupportEmailReviewReceiptSchema),
  hasMore: z.boolean(),
});
export const SupportEmailReviewQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
export const SupportEmailReviewCommandSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    action: z.enum(["retry", "release", "dismiss", "continue-without-unavailable-attachments"]),
  })
  .strict();
export type SupportEmailReviewCommand = z.infer<typeof SupportEmailReviewCommandSchema>;

export const SupportEmailConversationMessageSchema = z.object({
  id: z.string().uuid(),
  original: z.boolean(),
  from: SupportEmailContactSchema,
  sentAt: z.string().datetime(),
  subject: z.string(),
  body: z.string(),
  senderVerified: z.boolean(),
  attachmentWarning: z.boolean(),
});
export const SupportEmailConversationSchema = z.object({
  messages: z.array(SupportEmailConversationMessageSchema),
});

export const SupportEmailIntakeRequestedEvent = "helpdesk.customer-email.intake-requested";
export const SupportEmailIntakeRequestedPayloadSchema = z
  .object({
    workspaceId: z.string().min(1),
    receiptId: z.string().uuid(),
    revision: z.number().int().nonnegative(),
  })
  .strict();
export const CustomerSupportEmailReceivedEvent = "helpdesk.customer-email.received";
export const CustomerSupportEmailReceivedPayloadSchema = z
  .object({
    workspaceId: z.string().min(1),
    ticketId: z.string().min(1),
    receiptId: z.string().uuid(),
    ticketVersion: z.number().int().nonnegative(),
  })
  .strict();
