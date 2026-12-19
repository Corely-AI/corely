import { z } from "zod";
import { utcInstantSchema } from "../shared/local-date.schema";

export const PartyRoleTypeSchema = z.enum([
  "CUSTOMER",
  "SUPPLIER",
  "EMPLOYEE",
  "CONTACT",
  "STUDENT",
  "GUARDIAN",
]);
export type PartyRoleType = z.infer<typeof PartyRoleTypeSchema>;

export const PartyKindSchema = z.enum(["INDIVIDUAL", "ORGANIZATION"]);
export type PartyKind = z.infer<typeof PartyKindSchema>;

export const PartyRelationshipTypeSchema = z.enum(["WORKS_FOR", "SUBSIDIARY_OF", "PARTNER_OF"]);
export type PartyRelationshipType = z.infer<typeof PartyRelationshipTypeSchema>;

export const SocialPlatformSchema = z.enum([
  "linkedin",
  "facebook",
  "instagram",
  "x",
  "github",
  "tiktok",
  "youtube",
  "other",
]);
export type SocialPlatform = z.infer<typeof SocialPlatformSchema>;

export const ContactPointTypeSchema = z.enum(["EMAIL", "PHONE", "SOCIAL"]);
export type ContactPointType = z.infer<typeof ContactPointTypeSchema>;

export const PartyLifecycleStatusSchema = z.enum(["LEAD", "ACTIVE", "PAUSED", "ARCHIVED"]);
export type PartyLifecycleStatus = z.infer<typeof PartyLifecycleStatusSchema>;

export const ContactPointSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("EMAIL"),
    value: z.string(),
    isPrimary: z.boolean(),
  }),
  z.object({
    type: z.literal("PHONE"),
    value: z.string(),
    isPrimary: z.boolean(),
  }),
  z.object({
    type: z.literal("SOCIAL"),
    value: z.string().url(),
    platform: SocialPlatformSchema,
    label: z.string().optional(),
    isPrimary: z.boolean(),
  }),
]);

export const PartySocialContactPointSchema = z.object({
  type: z.literal("SOCIAL"),
  platform: SocialPlatformSchema,
  url: z.string().url(),
  label: z.string().optional(),
  isPrimary: z.boolean().optional(),
});
export type PartySocialContactPoint = z.infer<typeof PartySocialContactPointSchema>;

export const PartySocialLinksSchema = z.array(PartySocialContactPointSchema);

export const PartyContactPointSchema = z.object({
  type: ContactPointTypeSchema,
  value: z.string(),
  platform: SocialPlatformSchema.optional(),
  label: z.string().optional(),
  isPrimary: z.boolean(),
});
export type ContactPoint = z.infer<typeof ContactPointSchema>;

export const AddressSchema = z.object({
  line1: z.string(),
  line2: z.string().optional(),
  city: z.string().optional(),
  postalCode: z.string().optional(),
  country: z.string().optional(),
});

export type Address = z.infer<typeof AddressSchema>;

export const PartyDtoSchema = z.object({
  id: z.string(),
  tenantId: z.string(),
  mergedIntoPartyId: z.string().nullable().optional(),
  mergedAt: utcInstantSchema.nullable().optional(),
  // Core Identity
  kind: PartyKindSchema.default("INDIVIDUAL"),
  displayName: z.string(),
  // Individual Fields
  firstName: z.string().nullable().optional(),
  lastName: z.string().nullable().optional(),
  jobTitle: z.string().nullable().optional(),
  department: z.string().nullable().optional(),
  // Organization Fields
  organizationName: z.string().nullable().optional(),
  industry: z.string().nullable().optional(),
  website: z.string().nullable().optional(),
  // Common
  roles: z.array(PartyRoleTypeSchema),
  vatId: z.string().nullable(),
  notes: z.string().nullable(),
  tags: z.array(z.string()),
  email: z.string().email().nullable().optional(), // primary email (derived from contactPoints)
  phone: z.string().nullable().optional(), // primary phone (derived from contactPoints)
  billingAddress: AddressSchema.nullable().optional(), // billing address (derived from addresses)
  lifecycleStatus: PartyLifecycleStatusSchema,
  archivedAt: utcInstantSchema.nullable(),
  createdAt: utcInstantSchema,
  updatedAt: utcInstantSchema,
});

export type PartyDto = z.infer<typeof PartyDtoSchema>;
export type PartyDTO = PartyDto;

/** Why a contact may receive CRM email. Contacts without a record count as NONE. */
export const CrmEmailPermissionBasisSchema = z.enum(["OPT_IN", "EXISTING_CUSTOMER", "NONE"]);
export type CrmEmailPermissionBasis = z.infer<typeof CrmEmailPermissionBasisSchema>;
export const CrmContactTagSchema = z.string().trim().min(1).max(64);
export const CrmCustomFieldKeySchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/, "Use the field key, such as plan or region");
export const CrmContactFieldFilterSchema = z
  .object({
    key: CrmCustomFieldKeySchema,
    value: z.string().trim().min(1).max(500),
  })
  .strict();
export type CrmContactFieldFilter = z.infer<typeof CrmContactFieldFilterSchema>;

export const ListCrmIdentitiesSchema = z.object({
  kind: PartyKindSchema,
  q: z.string().trim().max(200).optional(),
  includeArchived: z.boolean().optional(),
  /** Contacts carrying any (or, with tagMatch "all", every) listed tag. */
  tags: z.array(CrmContactTagSchema).max(20).optional(),
  tagMatch: z.enum(["any", "all"]).optional(),
  /** Custom field values that must all match exactly. */
  fields: z.array(CrmContactFieldFilterSchema).max(10).optional(),
  /** Recorded email permission bases; NONE also matches contacts without a record. */
  permission: z.array(CrmEmailPermissionBasisSchema).max(3).optional(),
  /** Also return the number of contacts matching the filter. */
  includeCount: z.boolean().optional(),
  cursor: z.string().min(1).optional(),
  pageSize: z.number().int().min(1).max(100).default(30),
});
export type ListCrmIdentities = z.infer<typeof ListCrmIdentitiesSchema>;
export const CrmIdentityPageSchema = z.object({
  items: z.array(PartyDtoSchema),
  nextCursor: z.string().nullable(),
  /** Present when the request asked for includeCount. */
  total: z.number().int().nonnegative().optional(),
});
export type CrmIdentityPage = z.infer<typeof CrmIdentityPageSchema>;
export const PartyEmploymentSchema = z.object({
  idempotencyKey: z.string().min(1).max(200),
  companyId: z.string().min(1).nullable(),
  expectedCompanyIds: z.array(z.string().min(1)).optional(),
});
export type PartyEmployment = z.infer<typeof PartyEmploymentSchema>;
export const PartyEmployerSchema = z.object({
  companies: z.array(
    z.object({ id: z.string(), displayName: z.string(), archivedAt: utcInstantSchema.nullable() })
  ),
});
