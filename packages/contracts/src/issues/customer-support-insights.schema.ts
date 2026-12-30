import { z } from "zod";

export const CustomerSupportTopicSchema = z.enum([
  "BOOKING",
  "PAYMENT",
  "ACCOUNT",
  "NOTIFICATIONS",
  "GENERAL",
]);
export type CustomerSupportTopic = z.infer<typeof CustomerSupportTopicSchema>;

const source = z
  .object({
    ticketId: z.string().min(1).max(160),
    code: z.string(),
    topic: CustomerSupportTopicSchema,
    reviewRevision: z.number().int().positive(),
  })
  .strict();

export const CreateSupportKnowledgeSchema = z
  .object({ reviewRevision: source.shape.reviewRevision })
  .strict();
export const SupportInsightSettingsSchema = z.object({ enabled: z.boolean() }).strict();

export const CustomerSupportInsightsSchema = z
  .object({
    enabled: z.boolean(),
    limited: z.boolean(),
    articles: z.array(source).max(100),
    topics: z.array(
      z
        .object({
          topic: CustomerSupportTopicSchema.exclude(["GENERAL"]),
          count: z.number().int().min(2),
          tickets: z.array(source).max(10),
        })
        .strict()
    ),
  })
  .strict();

export const CustomerSupportEngineeringDraftSchema = z
  .object({
    title: z.string(),
    description: z.string(),
  })
  .strict();

export const PublishSupportKnowledgeSchema = z
  .object({
    revision: z.number().int().positive(),
    audience: z.literal("WORKSPACE"),
  })
  .strict();

export type CustomerSupportInsights = z.infer<typeof CustomerSupportInsightsSchema>;
