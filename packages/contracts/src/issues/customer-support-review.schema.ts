import { z } from "zod";
import { ConfirmSupportEmailReplySchema } from "./support-email-reply.schema";
import { SupportEmailCcSchema } from "./support-email-settings.schema";
import { CustomerChannelReviewReplySchema } from "./customer-support-channel.schema";

const revision = z.number().int().nonnegative();
const shortText = z.string().trim().min(1).max(2000);
const locale = z
  .string()
  .min(2)
  .max(35)
  .regex(/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/);
export const CustomerSupportReviewStateSchema = z.enum([
  "AWAITING_REVIEW",
  "NEEDS_INVESTIGATION",
  "RETURNED",
  "DISCARDED",
  "MANUAL",
  "APPROVED",
]);

export const CustomerSupportReviewEvidenceSchema = z
  .object({
    summary: shortText,
    confidence: z.enum(["LOW", "MEDIUM", "HIGH"]),
    missingFacts: z.array(shortText).max(10),
    sourceRevision: z.string().regex(/^[a-f0-9]{7,64}$/i),
    investigatedAt: z.string().datetime(),
    sources: z
      .array(
        z
          .object({
            path: z
              .string()
              .max(260)
              .regex(/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/)
              .refine((path) =>
                path.split("/").every((segment) => segment !== "." && segment !== "..")
              ),
            line: z.number().int().positive().max(10_000_000),
          })
          .strict()
      )
      .max(12),
  })
  .strict();

const submission = z
  .object({
    ticketId: z.string().min(1).max(160),
    ticketVersion: revision,
    idempotencyKey: z.string().uuid(),
    evidence: CustomerSupportReviewEvidenceSchema,
  })
  .strict();

export const ProposeCustomerSupportReplySchema = z.discriminatedUnion("outcome", [
  submission.extend({
    outcome: z.literal("DRAFT"),
    language: locale,
    body: ConfirmSupportEmailReplySchema.shape.body,
  }),
  submission.extend({
    outcome: z.literal("NEEDS_INVESTIGATION"),
    reason: shortText,
  }),
]);
export type ProposeCustomerSupportReply = z.infer<typeof ProposeCustomerSupportReplySchema>;

const command = z.object({ reviewRevision: revision, ticketVersion: revision }).strict();
export const CustomerSupportReviewCommandSchema = z.discriminatedUnion("action", [
  command.extend({ action: z.literal("edit"), body: ConfirmSupportEmailReplySchema.shape.body }),
  command.extend({
    action: z.literal("return"),
    instructions: shortText,
    ccOverride: SupportEmailCcSchema.optional(),
  }),
  command.extend({ action: z.literal("discard") }),
  command.extend({ action: z.literal("manual") }),
  command.extend({ action: z.literal("approve"), confirmation: ConfirmSupportEmailReplySchema }),
  command.extend({
    action: z.literal("approve-channel"),
    confirmation: CustomerChannelReviewReplySchema,
  }),
]);
export type CustomerSupportReviewCommand = z.infer<typeof CustomerSupportReviewCommandSchema>;

export const CustomerSupportReviewPointerSchema = z
  .object({
    revision,
    ticketVersion: revision,
    state: CustomerSupportReviewStateSchema,
    updatedAt: z.string().datetime(),
  })
  .strict();
export type CustomerSupportReviewPointer = z.infer<typeof CustomerSupportReviewPointerSchema>;

export const CustomerSupportReviewRevisionSchema = CustomerSupportReviewPointerSchema.extend({
  proposal: z
    .object({
      evidence: CustomerSupportReviewEvidenceSchema,
      agentId: z.string().min(1).max(160),
      originalBody: z.string().nullable(),
      editedBody: z.string().nullable(),
      language: locale.nullable(),
      reason: shortText.nullable(),
    })
    .strict(),
  instructions: shortText.nullable(),
  ccOverride: SupportEmailCcSchema.optional(),
  replyId: z.string().nullable(),
  disposition: z.enum(["USED", "EDITED"]).nullable(),
}).strict();
export type CustomerSupportReviewRevision = z.infer<typeof CustomerSupportReviewRevisionSchema>;

export const CustomerSupportReviewViewSchema = z
  .object({
    canReview: z.boolean(),
    submissionsEnabled: z.boolean(),
    ticketVersion: revision,
    stale: z.boolean(),
    retired: z.literal(true).optional(),
    review: CustomerSupportReviewRevisionSchema.nullable(),
  })
  .strict();
export type CustomerSupportReviewView = z.infer<typeof CustomerSupportReviewViewSchema>;

export const CUSTOMER_SUPPORT_REVIEW_CHANGED = "helpdesk.customer.review-changed";
export const CustomerSupportReviewChangedSchema = z
  .object({
    workspaceId: z.string().min(1),
    ticketId: z.string().min(1),
    reviewRevision: revision,
    state: CustomerSupportReviewStateSchema,
  })
  .strict();
