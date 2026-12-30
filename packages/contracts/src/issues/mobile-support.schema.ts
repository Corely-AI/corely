import { z } from "zod";
import {
  CustomerChannelMessageInputSchema,
  CustomerThreadIdSchema,
} from "./customer-support-channel.schema";

export const MobileSupportIntegrationIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/);
export const MobileSupportAccountBindingSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const MOBILE_SUPPORT_ACCOUNT_HEADER = "x-corely-mobile-account";
export const MobileSupportAccountScopeSchema = z
  .object({
    integrationId: MobileSupportIntegrationIdSchema,
    accountBinding: MobileSupportAccountBindingSchema,
  })
  .strict();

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
    accountBinding: MobileSupportAccountBindingSchema,
  })
  .strict();
export const MobileSupportStatusSchema = z.object({ accepting: z.boolean() }).strict();
export const MobileSupportAttachmentSchema = z.object({ url: z.string().url() }).strict();

export const MobileSupportSubmissionSchema = z
  .object({
    threadId: CustomerThreadIdSchema.nullable(),
    input: CustomerChannelMessageInputSchema,
  })
  .strict();

export const PendingMobileSupportMessageSchema = MobileSupportSubmissionSchema.extend({
  accountScope: MobileSupportAccountScopeSchema,
});

export const PendingMobileSupportMessagesSchema = z
  .array(PendingMobileSupportMessageSchema)
  .max(20);
export type MobileSupportSubmission = z.input<typeof MobileSupportSubmissionSchema>;
export type PendingMobileSupportMessage = z.infer<typeof PendingMobileSupportMessageSchema>;
