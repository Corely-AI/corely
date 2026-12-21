import { z } from "zod";
import {
  CrmContactFieldFilterSchema,
  CrmContactTagSchema,
  CrmEmailPermissionBasisSchema,
  PartyKindSchema,
} from "./party.types";

/** Bases that allow batch email. */
export const crmEmailableBases = ["OPT_IN", "EXISTING_CUSTOMER"] as const;
const tagSchema = CrmContactTagSchema;

/**
 * One contact filter shared by the contact list, saved segments and batches, so the web app
 * and the CLI select the same contacts.
 */
export const CrmContactFilterSchema = z
  .object({
    kind: PartyKindSchema.default("INDIVIDUAL"),
    q: z.string().trim().max(200).optional(),
    tags: z.array(tagSchema).max(20).default([]),
    tagMatch: z.enum(["any", "all"]).default("any"),
    fields: z.array(CrmContactFieldFilterSchema).max(10).default([]),
    permission: z.array(CrmEmailPermissionBasisSchema).max(3).default([]),
    includeArchived: z.boolean().default(false),
  })
  .strict();
export type CrmContactFilter = z.infer<typeof CrmContactFilterSchema>;
export type CrmContactFilterInput = z.input<typeof CrmContactFilterSchema>;

const asList = (value: unknown): string[] => {
  if (value === undefined || value === null || value === "") {
    return [];
  }
  const values = Array.isArray(value) ? value : [value];
  return values.flatMap((item) => String(item).split(",")).filter((item) => item.trim() !== "");
};

/**
 * Reads a contact filter from URL query parameters: `tag` (repeat or comma-separate),
 * `tagMatch=any|all`, `field=key=value` (repeat), `permission` (repeat or comma-separate).
 */
export const parseCrmContactFilterQuery = (query: Record<string, unknown>) => ({
  ...(query.kind !== undefined ? { kind: query.kind } : {}),
  ...(typeof query.q === "string" && query.q.trim() ? { q: query.q } : {}),
  tags: asList(query.tag ?? query.tags),
  ...(query.tagMatch !== undefined ? { tagMatch: query.tagMatch } : {}),
  fields: (Array.isArray(query.field) ? query.field : query.field ? [query.field] : []).map(
    (pair) => {
      const text = String(pair);
      const index = text.indexOf("=");
      return index < 1
        ? { key: text, value: "" }
        : { key: text.slice(0, index), value: text.slice(index + 1) };
    }
  ),
  permission: asList(query.permission),
  includeArchived: query.includeArchived === true || query.includeArchived === "true",
});

/** Writes a contact filter as URL query parameters, the inverse of parseCrmContactFilterQuery. */
export const crmContactFilterToQuery = (
  filter: CrmContactFilterInput,
  query = new URLSearchParams()
) => {
  query.set("kind", filter.kind ?? "INDIVIDUAL");
  if (filter.q) {
    query.set("q", filter.q);
  }
  for (const tag of filter.tags ?? []) {
    query.append("tag", tag);
  }
  if (filter.tagMatch && filter.tagMatch !== "any") {
    query.set("tagMatch", filter.tagMatch);
  }
  for (const field of filter.fields ?? []) {
    query.append("field", `${field.key}=${field.value}`);
  }
  for (const basis of filter.permission ?? []) {
    query.append("permission", basis);
  }
  if (filter.includeArchived) {
    query.set("includeArchived", "true");
  }
  return query;
};

export const CrmEmailPermissionSchema = z.object({
  partyId: z.string(),
  basis: CrmEmailPermissionBasisSchema,
  source: z.string().nullable(),
  grantedAt: z.string().nullable(),
  reason: z.string().nullable(),
  recordedAt: z.string().nullable(),
  recordedByUserId: z.string().nullable(),
});
export type CrmEmailPermission = z.infer<typeof CrmEmailPermissionSchema>;

export const SetCrmEmailPermissionSchema = z
  .object({
    basis: CrmEmailPermissionBasisSchema,
    source: z.string().trim().min(1).max(200),
    /** When permission was given (ISO date or instant). Defaults to now. */
    grantedAt: z.string().datetime({ offset: true }).or(z.string().date()).optional(),
    reason: z.string().trim().min(3).max(500),
    idempotencyKey: z.string().min(1).max(200),
  })
  .strict();
export type SetCrmEmailPermission = z.infer<typeof SetCrmEmailPermissionSchema>;

export const CrmSegmentSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  filter: CrmContactFilterSchema,
  /** Contacts matching the filter now. */
  count: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CrmSegment = z.infer<typeof CrmSegmentSchema>;

/** How many contacts in an audience may be emailed, and why the others may not. */
export const CrmAudienceSummarySchema = z.object({
  total: z.number().int().nonnegative(),
  emailable: z.number().int().nonnegative(),
  noEmail: z.number().int().nonnegative(),
  notPermitted: z.number().int().nonnegative(),
  suppressed: z.number().int().nonnegative(),
});
export type CrmAudienceSummary = z.infer<typeof CrmAudienceSummarySchema>;

export const CrmSegmentDetailSchema = CrmSegmentSchema.extend({
  audience: CrmAudienceSummarySchema,
});
export type CrmSegmentDetail = z.infer<typeof CrmSegmentDetailSchema>;

export const CreateCrmSegmentSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500).optional(),
    filter: CrmContactFilterSchema,
    idempotencyKey: z.string().min(1).max(200),
  })
  .strict();
export type CreateCrmSegment = z.infer<typeof CreateCrmSegmentSchema>;

export function segmentAssignmentTag(filter: CrmContactFilter) {
  return filter.kind === "INDIVIDUAL" &&
    !filter.q &&
    !filter.fields.length &&
    !filter.permission.length &&
    filter.tags.length === 1
    ? filter.tags[0]
    : undefined;
}

export const AddSegmentPersonSchema = z
  .object({
    personId: z.string().min(1),
    idempotencyKey: z.string().uuid(),
  })
  .strict();
export type AddSegmentPerson = z.infer<typeof AddSegmentPersonSchema>;

export const SegmentAssignmentCursorSchema = z.string().min(1).max(120).optional();
export const SegmentAssignmentPageSchema = z.object({
  items: z.array(z.object({ id: z.string(), name: z.string(), tag: CrmContactTagSchema })).max(200),
  nextCursor: z.string().nullable(),
});
export const CrmSegmentListSchema = z.object({ items: z.array(CrmSegmentSchema).max(200) });
export type CrmSegmentList = z.infer<typeof CrmSegmentListSchema>;

export const CrmSuppressionReasonSchema = z.enum([
  "UNSUBSCRIBED",
  "HARD_BOUNCE",
  "COMPLAINT",
  "MANUAL",
]);
export type CrmSuppressionReason = z.infer<typeof CrmSuppressionReasonSchema>;

export const CrmSuppressionSchema = z.object({
  id: z.string(),
  email: z.string(),
  reason: CrmSuppressionReasonSchema,
  source: z.string().nullable(),
  note: z.string().nullable(),
  createdByUserId: z.string().nullable(),
  createdAt: z.string(),
});
export type CrmSuppression = z.infer<typeof CrmSuppressionSchema>;

export const ListCrmSuppressionsSchema = z.object({
  q: z.string().trim().max(320).optional(),
  reason: CrmSuppressionReasonSchema.optional(),
  cursor: z.string().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListCrmSuppressions = z.infer<typeof ListCrmSuppressionsSchema>;

export const CrmSuppressionPageSchema = z.object({
  items: z.array(CrmSuppressionSchema),
  nextCursor: z.string().nullable(),
});
export type CrmSuppressionPage = z.infer<typeof CrmSuppressionPageSchema>;

export const AddCrmSuppressionSchema = z
  .object({
    email: z.string().trim().email().max(320),
    note: z.string().trim().max(500).optional(),
    idempotencyKey: z.string().min(1).max(200),
  })
  .strict();
export type AddCrmSuppression = z.infer<typeof AddCrmSuppressionSchema>;

export const RemoveCrmSuppressionSchema = z
  .object({
    reason: z.string().trim().min(3).max(500),
    idempotencyKey: z.string().min(1).max(200),
  })
  .strict();
export type RemoveCrmSuppression = z.infer<typeof RemoveCrmSuppressionSchema>;
