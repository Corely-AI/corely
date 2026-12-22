import { z } from "zod";

export const CrmNoReplyReminderHoursSchema = z.number().int().min(1).max(720);
export const CrmNoReplyReminderEvent = "crm.mail.no_reply_reminder.due";
const CrmNoReplyScanContinuationSchema = z.object({
  cursor: z.string().min(1).nullable(),
  policyVersion: z.number().int().nonnegative(),
  since: z.string().datetime(),
  startedAt: z.string().datetime(),
});
export type CrmNoReplyScanContinuation = z.infer<typeof CrmNoReplyScanContinuationSchema>;
export const CrmNoReplyReminderJobSchema = z.object({
  workspaceId: z.string().min(1),
  leadId: z.string().min(1),
  messageId: z.string().min(1),
  continuation: CrmNoReplyScanContinuationSchema.optional(),
});
export type CrmNoReplyReminderJob = z.infer<typeof CrmNoReplyReminderJobSchema>;
