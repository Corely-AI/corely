import { z } from "zod";
import { SupportEmailCcSchema } from "./support-email-settings.schema";

export const SupportEmailReplyAddressingSchema = z.object({
  from: z.string().email(),
  to: z.string().email(),
  subject: z.string().min(1).max(500),
});

export const ConfirmSupportEmailReplySchema = SupportEmailReplyAddressingSchema.extend({
  version: z.number().int().nonnegative(),
  idempotencyKey: z.string().uuid(),
  cc: SupportEmailCcSchema.optional(),
  body: z
    .string()
    .max(20_000)
    .refine((value) => Boolean(value.trim()) && !value.includes("\0")),
}).strict();

export const SupportEmailReplyStatusSchema = z.enum([
  "PENDING",
  "ACCEPTED",
  "SENT",
  "FAILED",
  "UNCERTAIN",
]);
export const SupportEmailReplyReasonSchema = z.enum([
  "PAUSED",
  "CONVERSATION_CHANGED",
  "REVIEW_REVOKED",
  "ROUTE_CHANGED",
  "PROVIDER_REJECTED",
  "BOUNCED",
  "COMPLAINED",
  "DELAYED",
  "ACK_UNKNOWN",
]);

export const SupportEmailReplySchema = ConfirmSupportEmailReplySchema.omit({
  idempotencyKey: true,
}).extend({
  id: z.string().regex(/^[0-9a-f]{64}$/),
  status: SupportEmailReplyStatusSchema,
  reason: SupportEmailReplyReasonSchema.nullable(),
  approvedBy: z.string(),
  approvedAt: z.string().datetime(),
  deliveredAt: z.string().datetime().nullable(),
  canRecover: z.boolean(),
  canReplace: z.boolean().optional(),
  canAcknowledgeUncertainty: z.boolean().optional(),
  uncertaintyAcknowledgedAt: z.string().datetime().nullable().optional(),
});

export const SupportEmailRepliesSchema = z.object({
  version: z.number().int().nonnegative(),
  addressing: SupportEmailReplyAddressingSchema.nullable(),
  paused: z.boolean(),
  defaultCc: SupportEmailCcSchema.optional(),
  replies: z.array(SupportEmailReplySchema),
});

export type ConfirmSupportEmailReply = z.infer<typeof ConfirmSupportEmailReplySchema>;
export type SupportEmailReplyAddressing = z.infer<typeof SupportEmailReplyAddressingSchema>;
export type SupportEmailReply = z.infer<typeof SupportEmailReplySchema>;
export type SupportEmailReplies = z.infer<typeof SupportEmailRepliesSchema>;
export const SUPPORT_EMAIL_REPLY_REQUESTED = "helpdesk.customer-email.reply-requested";
