import { z } from "zod";
export const ACTIVITY_TYPES = ["NOTE", "TASK", "CALL", "MEETING", "COMMUNICATION"] as const;
export function activityFormSchema(t: (key: string) => string) {
  return z
    .object({
      type: z.enum(ACTIVITY_TYPES),
      subject: z.string().trim().min(1, t("crm.activity.subjectRequired")),
      body: z.string().optional(),
      partyId: z.string().optional(),
      dealId: z.string().optional(),
      dueAt: z.string().optional(),
      channelKey: z.string().optional(),
      direction: z.enum(["INBOUND", "OUTBOUND"]).optional(),
      communicationStatus: z.enum(["LOGGED", "DRAFT"]).optional(),
    })
    .refine((value) => Boolean(value.partyId?.trim() || value.dealId?.trim()), {
      path: ["partyId"],
      message: t("crm.activity.relatedRequired"),
    });
}
export type ActivityFormValues = z.infer<ReturnType<typeof activityFormSchema>>;
