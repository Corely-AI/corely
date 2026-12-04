import { z } from "zod";
export const CrmMailProviderKindSchema = z.enum(["google_gmail", "microsoft_graph_mail", "resend"]);
export const CrmMailDeliveryStateSchema = z.enum([
  "PREPARED",
  "SENDING",
  "ACCEPTED",
  "RECORDED",
  "UNCERTAIN",
  "EXPIRED",
]);
export const CrmMailDeliveryReceiptSchema = z
  .object({
    id: z.string().regex(/^[a-f0-9]{64}$/),
    state: CrmMailDeliveryStateSchema,
    version: z.number().int().positive(),
    providerKind: CrmMailProviderKindSchema,
    createdAt: z.string().datetime(),
    expiresAt: z.string().datetime(),
    firstAttemptAt: z.string().datetime().nullable(),
    acceptedAt: z.string().datetime().nullable(),
    attempts: z.number().int().min(0).max(3),
    messageId: z.string().min(1).nullable(),
    canRetry: z.boolean(),
  })
  .strict();
export type CrmMailDeliveryReceipt = z.infer<typeof CrmMailDeliveryReceiptSchema>;
export const CrmMailDeliveryFactSchema = z
  .object({
    workspaceId: z.string().min(1),
    mailboxId: z.string().min(1),
    userId: z.string().min(1),
    receiptId: CrmMailDeliveryReceiptSchema.shape.id,
    state: CrmMailDeliveryStateSchema,
    version: z.number().int().positive(),
  })
  .strict();
export const GetCrmMailDeliverySchema = z
  .object({ idempotencyKey: z.string().min(1).max(200) })
  .strict();
