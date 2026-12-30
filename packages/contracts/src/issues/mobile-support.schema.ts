import { z } from "zod";
import {
  CustomerChannelMessageInputSchema,
  CustomerThreadIdSchema,
} from "./customer-support-channel.schema";

export const MobileSupportIntegrationIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);
export const MobileSupportExternalSessionSchema = z
  .object({
    subject: z
      .string()
      .min(1)
      .max(160)
      .refine((value) => value.trim().length > 0),
    sessionId: z
      .string()
      .min(1)
      .max(160)
      .refine((value) => value.trim().length > 0),
  })
  .strict();
export const MobileSupportIssueSessionSchema = MobileSupportExternalSessionSchema.extend({
  signedInUntil: z.string().datetime(),
});
export const MobileSupportSessionSchema = z
  .object({
    accessToken: z.string().regex(/^[0-9a-f]{64}\.[A-Za-z0-9_-]{43}$/),
    expiresAt: z.string().datetime(),
  })
  .strict();
export const MobileSupportStatusSchema = z.object({ accepting: z.boolean() }).strict();
export const MobileSupportAttachmentSchema = z.object({ url: z.string().url() }).strict();

export const PendingMobileSupportMessageSchema = z
  .object({
    threadId: CustomerThreadIdSchema.nullable(),
    input: CustomerChannelMessageInputSchema,
  })
  .strict();

export const PendingMobileSupportMessagesSchema = z
  .array(PendingMobileSupportMessageSchema)
  .max(20);
export type PendingMobileSupportMessage = z.input<typeof PendingMobileSupportMessageSchema>;
