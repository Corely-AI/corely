import { z } from "zod";

export const SUPPORT_EMAIL_DOMAIN = "inbound.corely.one";
export const SUPPORT_EMAIL_MAX_CC = 10;

export const SupportEmailCcSchema = z
  .array(
    z
      .string()
      .max(254)
      .email()
      .refine((address) => !/[\p{Cc}\p{Cf}]/u.test(address))
  )
  .max(SUPPORT_EMAIL_MAX_CC)
  .refine(
    (addresses) =>
      new Set(addresses.map((address) => address.toLowerCase())).size === addresses.length
  );

export const SupportEmailSettingsSchema = z.object({
  available: z.boolean(),
  enabled: z.boolean(),
  address: z.string().email().nullable(),
  hasAddress: z.boolean().optional(),
  revision: z.number().int().nonnegative(),
  lastSuccessfulTestAt: z.string().datetime().nullable(),
  pendingTest: z.object({ subject: z.string(), expiresAt: z.string().datetime() }).nullable(),
  defaultCc: SupportEmailCcSchema.optional(),
});

const settingsRevision = { expectedRevision: z.number().int().nonnegative() };
export const UpdateSupportEmailSettingsSchema = z.union([
  z
    .object({ action: z.enum(["enable", "pause", "rotate", "start-test"]), ...settingsRevision })
    .strict(),
  z
    .object({
      action: z.literal("set-default-cc"),
      defaultCc: SupportEmailCcSchema,
      ...settingsRevision,
    })
    .strict(),
]);

export type SupportEmailSettings = z.infer<typeof SupportEmailSettingsSchema>;
export type UpdateSupportEmailSettings = z.infer<typeof UpdateSupportEmailSettingsSchema>;
