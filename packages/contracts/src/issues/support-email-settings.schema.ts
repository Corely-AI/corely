import { z } from "zod";

export const SUPPORT_EMAIL_DOMAIN = "inbound.corely.one";

export const SupportEmailSettingsSchema = z.object({
  available: z.boolean(),
  enabled: z.boolean(),
  address: z.string().email().nullable(),
  revision: z.number().int().nonnegative(),
  lastSuccessfulTestAt: z.string().datetime().nullable(),
  pendingTest: z.object({ subject: z.string(), expiresAt: z.string().datetime() }).nullable(),
});

export const UpdateSupportEmailSettingsSchema = z
  .object({
    action: z.enum(["enable", "pause", "rotate", "start-test"]),
    expectedRevision: z.number().int().nonnegative(),
  })
  .strict();

export type SupportEmailSettings = z.infer<typeof SupportEmailSettingsSchema>;
export type UpdateSupportEmailSettings = z.infer<typeof UpdateSupportEmailSettingsSchema>;
