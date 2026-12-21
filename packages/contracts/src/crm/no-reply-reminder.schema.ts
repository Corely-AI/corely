import { z } from "zod";

export const CrmNoReplyReminderHoursSchema = z.number().int().min(1).max(720);
export const CrmNoReplyReminderEvent = "crm.mail.no_reply_reminder.due";
export const CrmNoReplyReminderJobSchema = z.object({
  workspaceId: z.string().min(1),
  leadId: z.string().min(1),
  messageId: z.string().min(1),
});
export type CrmNoReplyReminderJob = z.infer<typeof CrmNoReplyReminderJobSchema>;
