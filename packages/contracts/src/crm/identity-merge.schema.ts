import { z } from "zod";
import { PartyKindSchema, PartyRoleTypeSchema, PartyLifecycleStatusSchema } from "./party.types";

export const IdentityMergeFieldSchema = z.enum([
  "displayName",
  "firstName",
  "lastName",
  "organizationName",
  "jobTitle",
  "department",
  "industry",
  "website",
  "vatId",
  "notes",
  "size",
  "birthday",
  "email",
  "phone",
  "billingAddress",
]);
export type IdentityMergeField = z.infer<typeof IdentityMergeFieldSchema>;
export const IdentityMergeRecordSchema = z.object({
  id: z.string().min(1),
  kind: PartyKindSchema,
  values: z.record(IdentityMergeFieldSchema, z.string().nullable()),
  roles: z.array(PartyRoleTypeSchema),
  tags: z.array(z.string()),
  lifecycleStatus: PartyLifecycleStatusSchema,
  billingAddressId: z.string().nullable(),
  archivedAt: z.string().datetime().nullable(),
  mergedIntoPartyId: z.string().nullable(),
  updatedAt: z.string().datetime(),
  contacts: z.array(
    z.object({
      id: z.string(),
      type: z.enum(["EMAIL", "PHONE", "SOCIAL"]),
      value: z.string(),
      platform: z.string().nullable(),
      label: z.string().nullable(),
      isPrimary: z.boolean(),
    })
  ),
});
export type IdentityMergeRecord = z.infer<typeof IdentityMergeRecordSchema>;
export const IdentityDuplicateReasonSchema = z.enum(["email", "phone", "domain"]);
export const IdentityMergePreviewSchema = z.object({
  source: IdentityMergeRecordSchema,
  target: IdentityMergeRecordSchema,
  token: z.string().length(64),
  reasons: z.array(IdentityDuplicateReasonSchema),
  blockers: z.array(
    z.enum(["same-record", "kind", "archived", "already-merged", "roles", "tax", "limit"])
  ),
  defaults: z.record(IdentityMergeFieldSchema, z.enum(["source", "target"])),
});
export type IdentityMergePreview = z.infer<typeof IdentityMergePreviewSchema>;
export const MergeIdentitiesSchema = z
  .object({
    targetId: z.string().trim().min(1),
    previewToken: z.string().length(64),
    choices: z.record(IdentityMergeFieldSchema, z.enum(["source", "target"])),
    confirmed: z.literal(true),
    idempotencyKey: z.string().min(1).max(128),
  })
  .strict();
export type MergeIdentities = z.infer<typeof MergeIdentitiesSchema>;
export const IdentityDuplicateSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  kind: PartyKindSchema,
  reasons: z.array(IdentityDuplicateReasonSchema),
  score: z.number().int(),
});
export type IdentityDuplicate = z.infer<typeof IdentityDuplicateSchema>;
export const IdentityDuplicatesSchema = z.object({ items: z.array(IdentityDuplicateSchema) });
export const IdentityMergeResultSchema = z.object({ sourceId: z.string(), targetId: z.string() });
