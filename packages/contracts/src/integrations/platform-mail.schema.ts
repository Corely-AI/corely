import { z } from "zod";

/**
 * Value of `config.credentials` on a Resend connection that sends with Corely's own email
 * configuration instead of a tenant API key. Only the Corely operator tenant may use it.
 */
export const PLATFORM_MAIL_CREDENTIALS = "corely_platform";

/** Whether the current tenant may send through Corely's own email configuration. */
export const PlatformMailAvailabilitySchema = z
  .object({
    available: z.boolean(),
    /** Default sender when the connection names none; null when unavailable. */
    fromAddress: z.string().nullable(),
  })
  .strict();
export type PlatformMailAvailability = z.infer<typeof PlatformMailAvailabilitySchema>;

export function usesPlatformMailCredentials(config: Record<string, unknown> | null | undefined) {
  return config?.credentials === PLATFORM_MAIL_CREDENTIALS;
}
