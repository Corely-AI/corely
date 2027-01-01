import { z } from "zod";
import { corelyLocales } from "../localization";

/** Catalog prefixes of the coaching screens and the pages clients open. */
export const coachingTranslationAreas = {
  client: [
    "coachingDocuments.",
    "crm.coaching.debrief.",
    "ui.appointment-meeting.",
    "ui.coaching-booking.",
    "ui.coaching-preparation.",
  ],
  app: [
    "coaching.",
    "crm.coaching.",
    "ui.booking-paid-coaching-settings.",
    "ui.coaching-engagements-",
    "ui.coaching-translations.",
  ],
} as const;
export type CoachingTranslationArea = keyof typeof coachingTranslationAreas;

/** The area a catalog key belongs to, or null when it is outside the coaching screens. */
export const coachingTranslationArea = (key: string): CoachingTranslationArea | null => {
  if (!/^[A-Za-z0-9_.-]+$/.test(key)) {
    return null;
  }
  const startsWith = (prefixes: readonly string[]) =>
    prefixes.some((prefix) => key.startsWith(prefix));
  if (startsWith(coachingTranslationAreas.client)) {
    return "client";
  }
  return startsWith(coachingTranslationAreas.app) ? "app" : null;
};

const placeholder = /\$t\([^)]*\)|\{\{[^{}]+\}\}|\{[a-zA-Z][\w.]*\}|<\/?[a-zA-Z0-9][^<>]*>/g;
const placeholders = (text: string) => (text.match(placeholder) ?? []).sort().join();

/** A translation must keep every value and tag that the English text fills in. */
export const keepsTranslationPlaceholders = (source: string, text: string) =>
  placeholders(source) === placeholders(text);

const text = z.string().trim().min(1).max(2000);

export const CoachingTranslationKeySchema = z
  .string()
  .max(200)
  .refine((key) => coachingTranslationArea(key) !== null);
export const CoachingTranslationLocaleSchema = z
  .enum(corelyLocales)
  .refine((locale) => locale !== "en", "English is the source language.");
export const CoachingTranslationTokenSchema = z.string().regex(/^[a-f0-9]{64}$/);

export const ApprovedCoachingTranslationSchema = z.object({
  key: CoachingTranslationKeySchema,
  text,
  /** English text at approval. The translation stops applying when it changes. */
  source: text,
});
export type ApprovedCoachingTranslation = z.infer<typeof ApprovedCoachingTranslationSchema>;

export const ApprovedCoachingTranslationsOutputSchema = z.object({
  translations: z.array(ApprovedCoachingTranslationSchema),
});

export const SuggestCoachingTranslationSchema = z.object({
  key: CoachingTranslationKeySchema,
  text,
});

export const CoachingTranslationSuggestionSchema = SuggestCoachingTranslationSchema.extend({
  id: z.string(),
  contributorName: z.string().nullable(),
  origin: z.enum(["member", "community"]),
  createdAt: z.string().datetime(),
});
export type CoachingTranslationSuggestion = z.infer<typeof CoachingTranslationSuggestionSchema>;

export const CoachingTranslationWorkspaceSchema = z.object({
  approved: z.array(ApprovedCoachingTranslationSchema),
  suggestions: z.array(CoachingTranslationSuggestionSchema),
  communityLinkActive: z.boolean(),
});
export type CoachingTranslationWorkspace = z.infer<typeof CoachingTranslationWorkspaceSchema>;

export const ReviewCoachingTranslationSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("approve"), source: text, text }),
  z.object({ decision: z.literal("reject") }),
]);
export type ReviewCoachingTranslation = z.infer<typeof ReviewCoachingTranslationSchema>;

export const CoachingCommunityLinkSchema = z.object({ url: z.string().url() });

export const OpenCoachingCommunityLinkSchema = z.object({ token: CoachingTranslationTokenSchema });
export const CoachingCommunityTranslationsSchema = ApprovedCoachingTranslationsOutputSchema.extend({
  locale: CoachingTranslationLocaleSchema,
});
export const SuggestCommunityTranslationSchema = SuggestCoachingTranslationSchema.merge(
  OpenCoachingCommunityLinkSchema
).extend({ contributorName: z.string().trim().max(80).optional() });
