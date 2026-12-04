import { z } from "zod";
import { CrmNoteAttachmentSchema } from "./note-attachments.schema";
import { DealPipelineIdSchema } from "./pipeline.types";
export const CrmSearchKindSchema = z.enum([
  "PEOPLE",
  "COMPANIES",
  "LEADS",
  "DEALS",
  "NOTES",
  "DEAL_VIEWS",
  "PIPELINES",
  "DASHBOARD",
]);
export type CrmSearchKind = z.infer<typeof CrmSearchKindSchema>;
const id = z.string().min(1).max(200);
export const CrmNavigationTargetSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("PEOPLE"), id }).strict(),
  z.object({ type: z.literal("COMPANIES"), id }).strict(),
  z.object({ type: z.literal("LEADS"), id }).strict(),
  z.object({ type: z.literal("DEALS"), id }).strict(),
  z.object({ type: z.literal("NOTES"), id }).strict(),
  z.object({ type: z.literal("PIPELINES"), id: DealPipelineIdSchema }).strict(),
  z
    .object({
      type: z.literal("DEAL_VIEWS"),
      id: z.string().uuid(),
      visibility: z.enum(["PERSONAL", "SHARED"]),
    })
    .strict(),
  z.object({ type: z.literal("DASHBOARD") }).strict(),
]);
export type CrmNavigationTarget = z.infer<typeof CrmNavigationTargetSchema>;
export const CrmSearchQuerySchema = z
  .object({
    q: z.string().trim().min(2).max(120),
    type: CrmSearchKindSchema.optional(),
    limit: z.coerce.number().int().min(1).max(30).default(20),
  })
  .strict();
export type CrmSearchQuery = z.infer<typeof CrmSearchQuerySchema>;
export const CrmSearchHitSchema = z
  .object({
    target: CrmNavigationTargetSchema,
    title: z.string().max(300),
    subtitle: z.string().max(300).nullable(),
    context: z.string().max(200).nullable(),
    href: z.string().startsWith("/crm").max(8000),
  })
  .strict();
export type CrmSearchHit = z.infer<typeof CrmSearchHitSchema>;
export const CrmSearchResultSchema = z
  .object({
    items: z.array(CrmSearchHitSchema).max(30),
    hasMore: z.boolean(),
  })
  .strict();
export const ResolveCrmNavigationSchema = z.object({ target: CrmNavigationTargetSchema }).strict();
export const CrmFavoriteEntrySchema = z
  .object({
    key: z.string().regex(/^[a-f0-9]{64}$/),
    target: CrmNavigationTargetSchema,
    record: CrmSearchHitSchema.nullable(),
  })
  .strict();
export const CrmFavoritesSchema = z
  .object({
    version: z.number().int().nonnegative(),
    items: z.array(CrmFavoriteEntrySchema).max(50),
  })
  .strict();
export type CrmFavorites = z.infer<typeof CrmFavoritesSchema>;
export const MutateCrmFavoriteSchema = ResolveCrmNavigationSchema.extend({
  idempotencyKey: z.string().min(1).max(200),
}).strict();
export type MutateCrmFavorite = z.infer<typeof MutateCrmFavoriteSchema>;
export const ReorderCrmFavoritesSchema = z
  .object({
    expectedVersion: z.number().int().nonnegative(),
    keys: z
      .array(z.string().regex(/^[a-f0-9]{64}$/))
      .max(50)
      .refine((keys) => new Set(keys).size === keys.length, "Use distinct favorite keys"),
    idempotencyKey: z.string().min(1).max(200),
  })
  .strict();
export type ReorderCrmFavorites = z.infer<typeof ReorderCrmFavoritesSchema>;
export const CrmNoteDetailSchema = z
  .object({
    id,
    subject: z.string(),
    body: z.string().nullable(),
    partyId: id.nullable(),
    dealId: id.nullable(),
    leadId: id.nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    createdByUserId: id.nullable(),
    pinned: z.boolean(),
    attachments: z.array(CrmNoteAttachmentSchema).max(10),
  })
  .strict();
export type CrmNoteDetail = z.infer<typeof CrmNoteDetailSchema>;
export const CrmFavoriteFactSchema = z
  .object({
    workspaceId: id,
    userId: id,
    version: z.number().int().positive(),
    key: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
  })
  .strict();
