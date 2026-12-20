import {
  CrmContactFieldFilterSchema,
  CrmContactTagSchema,
  type CrmContactFieldFilter,
  type CrmContactFilterInput,
  type CrmEmailPermissionBasis,
  type PartyKind,
} from "@corely/contracts";

export const maxTagFilters = 20;
export const maxFieldFilters = 10;

/** What the filter bar edits. Field rows may be incomplete while the user types. */
export type ContactFilterDraft = {
  tags: string[];
  tagMatch: "any" | "all";
  fields: { key: string; value: string }[];
  permission: CrmEmailPermissionBasis[];
};

export const emptyContactFilterDraft = (): ContactFilterDraft => ({
  tags: [],
  tagMatch: "any",
  fields: [],
  permission: [],
});

export const isCompleteFieldFilter = (row: { key: string; value: string }) =>
  CrmContactFieldFilterSchema.safeParse(row).success;

/** Adds a tag unless it is blank, invalid, already present or over the limit. */
export function addTagFilter(tags: readonly string[], raw: string) {
  const parsed = CrmContactTagSchema.safeParse(raw);
  if (!parsed.success || tags.length >= maxTagFilters) {
    return [...tags];
  }
  const tag = parsed.data;
  return tags.some((existing) => existing.toLowerCase() === tag.toLowerCase())
    ? [...tags]
    : [...tags, tag];
}

/**
 * The contact filter the list, segment and batch requests use. Incomplete field rows are
 * left out until both key and value are valid.
 */
export function toContactFilter(
  draft: ContactFilterDraft,
  base: { kind: PartyKind; q?: string; includeArchived?: boolean }
): CrmContactFilterInput {
  const fields: CrmContactFieldFilter[] = draft.fields
    .map((row) => CrmContactFieldFilterSchema.safeParse(row))
    .flatMap((result) => (result.success ? [result.data] : []));
  return {
    kind: base.kind,
    ...(base.q?.trim() ? { q: base.q.trim() } : {}),
    tags: draft.tags,
    tagMatch: draft.tagMatch,
    fields,
    permission: draft.permission,
    includeArchived: base.includeArchived ?? false,
  };
}

export const contactFilterIsNarrowed = (draft: ContactFilterDraft) =>
  draft.tags.length > 0 || draft.fields.some(isCompleteFieldFilter) || draft.permission.length > 0;
