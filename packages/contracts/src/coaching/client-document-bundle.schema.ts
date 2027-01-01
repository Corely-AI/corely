import { z } from "zod";

export const CoachingClientDocumentKindSchema = z.enum([
  "invoice",
  "agreement",
  "preparation",
  "debrief",
]);
export type CoachingClientDocumentKind = z.infer<typeof CoachingClientDocumentKindSchema>;

export const RequestCoachingDocumentLinkSchema = z.object({
  email: z.string().trim().email().max(254),
});

export const CoachingDocumentGrantSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/),
});

export const ListCoachingDocumentsOutputSchema = z.object({
  documents: z.array(CoachingClientDocumentKindSchema),
  /** Whether the coach offers the client assistant for this engagement. */
  assistant: z.boolean().default(false),
});

export const DownloadCoachingDocumentSchema = CoachingDocumentGrantSchema.extend({
  kind: z.union([z.literal("bundle"), CoachingClientDocumentKindSchema]),
});

export const AskCoachingHistorySchema = CoachingDocumentGrantSchema.extend({
  question: z.string().trim().min(3).max(500),
});

export const CoachingHistorySourceSchema = z.object({
  kind: z.enum(["session", "preparation", "debrief"]),
  sequenceNo: z.number().int().positive(),
  sessionAt: z.string().datetime(),
});
export type CoachingHistorySource = z.infer<typeof CoachingHistorySourceSchema>;

export const CoachingHistoryAnswerSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("answered"),
    answer: z.string().min(1),
    sources: z.array(CoachingHistorySourceSchema).min(1),
    checkedAt: z.string().datetime(),
    /** Older records left out because the history exceeded the request limit. */
    omittedRecords: z.number().int().nonnegative(),
  }),
  z.object({ status: z.literal("insufficient") }),
  z.object({ status: z.literal("unavailable") }),
]);
export type CoachingHistoryAnswer = z.infer<typeof CoachingHistoryAnswerSchema>;
