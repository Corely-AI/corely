import { z } from "zod";
import { PaymentBatchLineSchema } from "./payment-batch.schema";

const member = z.string().min(1).max(128);
const version = z.number().int().positive();
const recipients = z.array(z.string().trim().email().max(254)).max(20);
export const PaymentBatchHandoffSettingsSchema = z
  .object({
    reviewerId: member,
    alternateId: member.nullable(),
    senderIds: z.array(member).min(1).max(30),
    recipients,
    language: z.enum(["en", "de", "vi"]),
    template: z.enum(["SUMMARY", "REFERENCE_ONLY"]),
    sendingEnabled: z.boolean(),
    requireOriginals: z.boolean(),
  })
  .strict()
  .refine(({ reviewerId, alternateId }) => reviewerId !== alternateId, {
    path: ["alternateId"],
    message: "Choose a different alternate reviewer",
  })
  .refine(({ sendingEnabled, recipients }) => !sendingEnabled || recipients.length > 0, {
    path: ["recipients"],
    message: "Enter an email recipient to enable sending",
  });
export const PaymentBatchHandoffDecisionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("SUBMIT"), version }).strict(),
  z.object({ action: z.literal("APPROVE"), version }).strict(),
  z
    .object({ action: z.literal("REJECT"), version, reason: z.string().trim().min(1).max(500) })
    .strict(),
  z
    .object({ action: z.literal("RETURN"), version, reason: z.string().trim().min(1).max(500) })
    .strict(),
  z
    .object({ action: z.literal("WITHDRAW"), version, reason: z.string().trim().min(1).max(500) })
    .strict(),
]);
export const PaymentBatchHandoffConfirmSchema = z
  .object({
    version,
    previewRevision: z.string().length(64),
    confirm: z.literal(true),
  })
  .strict();
export const PaymentBatchHandoffReviewSchema = z.object({
  id: z.string().uuid(),
  version,
  status: z.enum(["PENDING", "APPROVED", "RETURNED", "REJECTED", "WITHDRAWN"]),
  requesterId: member,
  decisionBy: member.nullable(),
  reason: z.string().nullable(),
  decidedAt: z.string().datetime().nullable(),
  routeRevision: z.string(),
});
export const PaymentBatchHandoffDeliverySchema = z.object({
  id: z.string().uuid(),
  version,
  status: z.enum(["QUEUED", "DISPATCHING", "DELIVERED", "FAILED", "UNCERTAIN"]),
  previewRevision: z.string(),
  requestedBy: member,
  deliveredAt: z.string().datetime().nullable(),
});
export const PaymentBatchHandoffPreviewSchema = z.object({
  version,
  revision: z.string(),
  recipients,
  subject: z.string(),
  body: z.string(),
  evidence: z.array(
    z.object({
      source: PaymentBatchLineSchema.shape.source,
      authenticatedPath: z.string(),
      available: z.boolean(),
    })
  ),
  canSend: z.boolean(),
});
export const PaymentBatchHandoffViewSchema = z.object({
  review: PaymentBatchHandoffReviewSchema.nullable(),
  delivery: PaymentBatchHandoffDeliverySchema.nullable(),
  canSubmit: z.boolean(),
  canDecide: z.boolean(),
  canWithdraw: z.boolean(),
  canPreview: z.boolean(),
  canConfigure: z.boolean(),
  configured: z.boolean(),
});
export const PaymentBatchHandoffDeliveredEventSchema = z.object({
  workspaceId: z.string(),
  batchId: z.string().uuid(),
  version,
  deliveredAt: z.string().datetime(),
  deliveryId: z.string().uuid(),
});
export const PAYMENT_BATCH_HANDOFF_DELIVERED = "finance.payment-batch.handoff-delivered";
export type PaymentBatchHandoffSettings = z.infer<typeof PaymentBatchHandoffSettingsSchema>;
export type PaymentBatchHandoffDecision = z.infer<typeof PaymentBatchHandoffDecisionSchema>;
export type PaymentBatchHandoffReview = z.infer<typeof PaymentBatchHandoffReviewSchema>;
export type PaymentBatchHandoffDelivery = z.infer<typeof PaymentBatchHandoffDeliverySchema>;
export type PaymentBatchHandoffPreview = z.infer<typeof PaymentBatchHandoffPreviewSchema>;
