import { z } from "zod";
import {
  PostSupportMessageSchema,
  SubmitSupportTicketSchema,
  SupportSettingsSchema,
  SupportTicketAttachmentSchema,
  SupportTicketHistoryEntrySchema,
  SupportTicketListQuerySchema,
  SupportTicketMessageSchema,
  SupportTicketQueueFieldsSchema,
  SupportTicketSummarySchema,
} from "./support-ticket.schema";

export const CustomerSupportResponseDueEvent = "helpdesk.customer.response-due";
export const CustomerSupportDigestEvent = "helpdesk.customer.digest";
export const CustomerSupportNoticeRefreshEvent = "helpdesk.customer.notice-refresh";
export const CustomerSupportNoticeBackfillEvent = "helpdesk.customer.notice-backfill";

export const CustomerSupportNotificationSettingsSchema = z
  .object({
    enabled: z.boolean(),
    digestTime: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    timeZone: z
      .string()
      .max(64)
      .refine((value) => {
        try {
          new Intl.DateTimeFormat("en", { timeZone: value });
          return true;
        } catch {
          return false;
        }
      }, "Enter an IANA time zone"),
  })
  .strict();
export type CustomerSupportNotificationSettings = z.infer<
  typeof CustomerSupportNotificationSettingsSchema
>;

export const CustomerSupportNotificationHealthSchema = z.object({
  eligibleReviewers: z.number().int().nonnegative(),
  unavailableReviewers: z.number().int().nonnegative(),
});
const digestGroup = z.object({
  count: z.number().int().nonnegative(),
  ticketIds: z.array(z.string()),
});
export const CustomerSupportNoticeLandingSchema = z.object({
  ticketId: z.string().nullable(),
  groups: z
    .object({
      newWork: digestGroup,
      ready: digestGroup,
      investigation: digestGroup,
      overdue: digestGroup,
    })
    .optional(),
});

export const CustomerSupportPermissions = {
  manage: "helpdesk.customer.manage",
  review: "helpdesk.customer.review",
} as const;

export const CustomerSupportContactSchema = z
  .object({
    email: z.string().trim().email().max(254),
    name: z.string().trim().min(1).max(160).optional(),
  })
  .strict();
export type CustomerSupportContact = z.infer<typeof CustomerSupportContactSchema>;

export const CustomerSupportTicketContactSchema = CustomerSupportContactSchema.extend({
  email: CustomerSupportContactSchema.shape.email.nullable(),
});
export type CustomerSupportTicketContact = z.infer<typeof CustomerSupportTicketContactSchema>;
export const CustomerSupportChannelSchema = z.enum(["MANUAL", "EMAIL", "WEB_CHAT", "MOBILE"]);
export type CustomerSupportChannel = z.infer<typeof CustomerSupportChannelSchema>;

export const CustomerSupportSettingsSchema = SupportSettingsSchema.extend({
  enabled: z.boolean(),
  replyProposalsEnabled: z.boolean().optional(),
  websiteChatEnabled: z.boolean().optional(),
  websiteChatSiteId: z.string().min(1).max(160).nullable().optional(),
  notifications: CustomerSupportNotificationSettingsSchema.optional(),
  reviewerUserIds: z.array(z.string().min(1).max(160)).max(25),
}).strict();
export type CustomerSupportSettings = z.infer<typeof CustomerSupportSettingsSchema>;

export const CustomerSupportAccessSchema = z
  .object({
    enabled: z.boolean(),
    canManage: z.boolean(),
    canConfigure: z.boolean(),
  })
  .strict();

export const LogCustomerSupportQuestionSchema = SubmitSupportTicketSchema.omit({ category: true })
  .extend({ contact: CustomerSupportContactSchema })
  .strict();
export type LogCustomerSupportQuestion = z.infer<typeof LogCustomerSupportQuestionSchema>;

export const CustomerSupportListQuerySchema = SupportTicketListQuerySchema.omit({
  view: true,
  category: true,
}).strict();

const customerTicket = SupportTicketSummarySchema.omit({ category: true })
  .extend({
    kind: z.literal("CUSTOMER"),
    channel: CustomerSupportChannelSchema,
    queue: SupportTicketQueueFieldsSchema.omit({ requesterUserId: true }),
  })
  .strict();

export const CustomerSupportListSchema = z
  .object({
    items: z.array(customerTicket),
    total: z.number().int().nonnegative(),
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
  })
  .strict();
export type CustomerSupportList = z.infer<typeof CustomerSupportListSchema>;

export const CustomerSupportDetailSchema = z
  .object({
    ticket: customerTicket.extend({
      description: z.string(),
      contact: CustomerSupportTicketContactSchema,
    }),
    messages: z.array(SupportTicketMessageSchema),
    attachments: z.array(SupportTicketAttachmentSchema),
    history: z.array(SupportTicketHistoryEntrySchema),
  })
  .strict();
export type CustomerSupportDetail = z.infer<typeof CustomerSupportDetailSchema>;

export const AddCustomerSupportNoteSchema = PostSupportMessageSchema.pick({
  body: true,
  idempotencyKey: true,
})
  .extend({ version: z.number().int().nonnegative() })
  .strict();
export type AddCustomerSupportNote = z.infer<typeof AddCustomerSupportNoteSchema>;
