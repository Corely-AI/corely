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
});

export const DownloadCoachingDocumentSchema = CoachingDocumentGrantSchema.extend({
  kind: z.union([z.literal("bundle"), CoachingClientDocumentKindSchema]),
});
