import { z } from "zod";
import { CrmNoReplyReminderHoursSchema } from "./no-reply-reminder.schema";
import { CrmMailDeliveryReceiptSchema } from "./mail-delivery.schema";
import { IntegrationKindSchema } from "../integrations";

const EmailAddressSchema = z.object({
  name: z.string().nullable().optional(),
  email: z.string().email(),
});

export const CrmMailboxDtoSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  workspaceId: z.string(),
  integrationConnectionId: z.string(),
  providerKind: IntegrationKindSchema,
  address: z.string().email(),
  displayName: z.string().nullable().optional(),
  syncCursor: z.string().nullable().optional(),
  syncVersion: z.number().int().nonnegative().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CrmMailboxDto = z.infer<typeof CrmMailboxDtoSchema>;

export const CrmMailThreadDtoSchema = z.object({
  id: z.string(),
  mailboxId: z.string(),
  externalThreadId: z.string(),
  subject: z.string().nullable().optional(),
  snippet: z.string().nullable().optional(),
  lastMessageAt: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CrmMailThreadDto = z.infer<typeof CrmMailThreadDtoSchema>;

export const CrmMailMessageDtoSchema = z.object({
  id: z.string(),
  mailboxId: z.string(),
  threadId: z.string(),
  externalMessageId: z.string(),
  direction: z.enum(["INBOUND", "OUTBOUND"]),
  subject: z.string().nullable().optional(),
  from: EmailAddressSchema.nullable().optional(),
  to: z.array(EmailAddressSchema),
  cc: z.array(EmailAddressSchema),
  bcc: z.array(EmailAddressSchema),
  snippet: z.string().nullable().optional(),
  bodyPreview: z.string().nullable().optional(),
  replySubject: z.string().optional(),
  sentAt: z.string().nullable().optional(),
  receivedAt: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CrmMailMessageDto = z.infer<typeof CrmMailMessageDtoSchema>;

export const CrmMailEngagementSchema = z.object({
  firstOpenedAt: z.string().datetime().nullable(),
  openCount: z.number().int().nonnegative(),
  clickCount: z.number().int().nonnegative(),
  recentClicks: z.array(
    z.object({ clickedAt: z.string().datetime(), domain: z.string().nullable() })
  ),
});
export type CrmMailEngagement = z.infer<typeof CrmMailEngagementSchema>;

export const CrmOutreachMailMessageSchema = CrmMailMessageDtoSchema.extend({
  engagement: CrmMailEngagementSchema.optional(),
});

export const ListCrmMailboxesSchema = z.object({
  items: z
    .array(
      CrmMailboxDtoSchema.omit({ syncCursor: true }).extend({
        canRead: z.boolean(),
        canSend: z.boolean(),
        /** False when the connection only sends, so there is no received mail to sync. */
        readsInbox: z.boolean().default(true),
      })
    )
    .max(100),
  hasMore: z.boolean(),
});
export const ListCrmMailboxMessagesSchema = z.object({
  items: z.array(CrmMailMessageDtoSchema).max(50),
  hasMore: z.boolean(),
});
export const CreateCrmMailboxInputSchema = z.object({
  workspaceId: z.string(),
  integrationConnectionId: z.string(),
  address: z.string().email(),
  displayName: z.string().optional(),
});
export type CreateCrmMailboxInput = z.infer<typeof CreateCrmMailboxInputSchema>;

export const CreateCrmMailboxOutputSchema = z.object({
  mailbox: CrmMailboxDtoSchema,
});
export type CreateCrmMailboxOutput = z.infer<typeof CreateCrmMailboxOutputSchema>;

export const CrmMailRecordTargetSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("party"), id: z.string().min(1) }).strict(),
  z.object({ type: z.literal("lead"), id: z.string().min(1) }).strict(),
  z.object({ type: z.literal("deal"), id: z.string().min(1) }).strict(),
]);
export type CrmMailRecordTarget = z.infer<typeof CrmMailRecordTargetSchema>;

export const LeadReplyPreviewProofSchema = z.object({
  expiresAt: z.string().datetime(),
  proof: z.string().regex(/^[a-f0-9]{64}$/),
});
export type LeadReplyPreviewProof = z.infer<typeof LeadReplyPreviewProofSchema>;

export const LeadReplyPreviewInputSchema = z.object({
  language: z.enum(["en", "de", "vi"]).default("en"),
});

export const LeadReplyPreviewSchema = z.object({
  activityId: z.string(),
  mailboxId: z.string(),
  replySubject: z.string().optional(),
  at: z.string().datetime(),
  retrievedAt: z.string().datetime(),
  sender: z.string().email(),
  subject: z.string().nullable(),
  summary: z.string(),
  confidence: z.number().min(0).max(1),
  suggestion: z.string().nullable(),
  review: LeadReplyPreviewProofSchema,
  canReply: z.boolean(),
});
export type LeadReplyPreview = z.infer<typeof LeadReplyPreviewSchema>;

export const SendCrmMailboxMessageInputSchema = z.object({
  mailboxId: z.string(),
  target: CrmMailRecordTargetSchema.optional(),
  replyActivityId: z.string().min(1).optional(),
  leadReplyPreview: LeadReplyPreviewProofSchema.optional(),
  noReplyReminderHours: CrmNoReplyReminderHoursSchema.optional(),
  recipientPartyId: z.string().min(1).optional(),
  to: z.array(z.string().email()).min(1).max(50),
  cc: z.array(z.string().email()).max(50).optional(),
  bcc: z.array(z.string().email()).max(50).optional(),
  subject: z
    .string()
    .min(1)
    .max(300)
    .refine((value) => !/[\r\n]/.test(value), "Subject must be one line"),
  html: z.string().max(65536).optional(),
  text: z.string().max(32768).optional(),
  approved: z.boolean().optional(),
  expectedReceiptVersion: z.number().int().positive().optional(),
  idempotencyKey: z.string().min(1).max(200).optional(),
});
export type SendCrmMailboxMessageInput = z.infer<typeof SendCrmMailboxMessageInputSchema>;

const CrmDraftMailReviewReceiptSchema = z.strictObject({
  idempotencyKey: z.string(),
  receipt: CrmMailDeliveryReceiptSchema,
});

export const CrmDraftMailReviewSchema = z.union([
  CrmDraftMailReviewReceiptSchema.extend({
    from: z.string().email(),
    to: z.array(z.string().email()).min(1),
    cc: z.array(z.string().email()),
    subject: z.string(),
    text: z.string(),
  }),
  CrmDraftMailReviewReceiptSchema,
]);

export const SendCrmDraftMailSchema = z
  .object({
    approved: z.literal(true),
    idempotencyKey: z.string().min(1).max(200),
    expectedReceiptVersion: z.number().int().positive(),
  })
  .strict();
export type SendCrmDraftMail = z.infer<typeof SendCrmDraftMailSchema>;

export const LeadReplyDeliveryInputSchema = SendCrmMailboxMessageInputSchema.extend({
  leadReplyPreview: LeadReplyPreviewProofSchema,
});
export type LeadReplyDeliveryInput = z.infer<typeof LeadReplyDeliveryInputSchema>;

export const SendCrmMailboxMessageOutputSchema = z.object({
  message: CrmMailMessageDtoSchema,
  receipt: CrmMailDeliveryReceiptSchema.optional(),
});
export type SendCrmMailboxMessageOutput = z.infer<typeof SendCrmMailboxMessageOutputSchema>;

export const ShareCrmMailMessageSchema = z
  .object({
    target: CrmMailRecordTargetSchema,
    confirmed: z.literal(true),
    idempotencyKey: z.string().min(1).max(200),
  })
  .strict();
export const ShareCrmMailMessageResultSchema = z.object({ activityId: z.string().min(1) }).strict();
export type ShareCrmMailMessage = z.infer<typeof ShareCrmMailMessageSchema>;
export const SyncCrmMailboxInputSchema = z.object({
  mailboxId: z.string(),
  limit: z.number().int().positive().max(200).optional(),
  since: z.string().datetime().optional(),
});
export type SyncCrmMailboxInput = z.infer<typeof SyncCrmMailboxInputSchema>;

export const SyncCrmMailboxOutputSchema = z.object({
  mailbox: CrmMailboxDtoSchema,
  threads: z.array(CrmMailThreadDtoSchema),
  messages: z.array(CrmMailMessageDtoSchema),
});
export type SyncCrmMailboxOutput = z.infer<typeof SyncCrmMailboxOutputSchema>;
