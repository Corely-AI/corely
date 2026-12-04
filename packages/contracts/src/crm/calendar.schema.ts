import { z } from "zod";
import { ShareCrmMailMessageSchema } from "./mailboxes.schema";
const fields = {
  subject: z.string().trim().min(1).max(300),
  body: z.string().max(8000),
  location: z.string().max(500),
  attendees: z.array(z.string().email()).max(50),
  startsAt: z
    .string()
    .datetime()
    .transform((value) => new Date(value).toISOString()),
  endsAt: z
    .string()
    .datetime()
    .transform((value) => new Date(value).toISOString()),
  timeZone: z
    .string()
    .max(100)
    .refine((value) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: value });
        return true;
      } catch {
        return false;
      }
    }, "Use a valid time zone"),
  target: ShareCrmMailMessageSchema.shape.target,
};
const validRange = (value: { startsAt: string; endsAt: string }) =>
  Date.parse(value.endsAt) > Date.parse(value.startsAt) &&
  Date.parse(value.endsAt) - Date.parse(value.startsAt) <= 7 * 86400000;
export const SaveCrmMeetingSchema = z
  .object({
    ...fields,
    expectedVersion: z.number().int().nonnegative(),
    idempotencyKey: z.string().min(1).max(128),
  })
  .strict()
  .refine(validRange, "A meeting must end after it starts, within seven days");
export type SaveCrmMeeting = z.infer<typeof SaveCrmMeetingSchema>;
export const CrmMeetingSchema = z
  .object({
    ...fields,
    id: z.string().min(1),
    workspaceId: z.string().min(1),
    ownerUserId: z.string().min(1),
    version: z.number().int().positive(),
    status: z.enum(["OPEN", "COMPLETED", "CANCELED"]),
  })
  .strict()
  .refine(validRange);
export type CrmMeeting = z.infer<typeof CrmMeetingSchema>;
export const ListCrmMeetingsSchema = z.object({
  items: z.array(CrmMeetingSchema).max(200),
  hasMore: z.boolean(),
});
export const CrmCalendarRangeSchema = z
  .object({ from: z.string().datetime(), to: z.string().datetime() })
  .strict()
  .refine(
    (value) =>
      Date.parse(value.to) > Date.parse(value.from) &&
      Date.parse(value.to) - Date.parse(value.from) <= 93 * 86400000,
    "Use a range of up to 93 days"
  );
export const TransitionCrmMeetingSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    idempotencyKey: z.string().min(1).max(128),
    status: z.enum(["COMPLETED", "CANCELED"]),
  })
  .strict();
export const CrmMeetingFactSchema = z
  .object({
    workspaceId: z.string().min(1),
    ownerUserId: z.string().min(1),
    meetingId: z.string().min(1),
    version: z.number().int().positive(),
    status: z.enum(["OPEN", "COMPLETED", "CANCELED"]),
  })
  .strict();
