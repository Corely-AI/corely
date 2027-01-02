import type { InitiativeFormValues } from "./initiative-form";

type PlainField = Exclude<keyof InitiativeFormValues, "memberStaffIds">;

/**
 * What the user changed in the form, apart from the record it is shown on. After a conflict the
 * same edits go on top of the newer record, so nobody else's change is undone.
 */
export interface InitiativeEdits {
  fields: Partial<Pick<InitiativeFormValues, PlainField>>;
  /** Members the user added (`true`) or removed (`false`). */
  members: Record<string, boolean>;
}
export const noEdits: InitiativeEdits = { fields: {}, members: {} };

/** The form values: the loaded record with the user's edits on top. */
export function applyEdits(
  loaded: InitiativeFormValues,
  { fields, members }: InitiativeEdits
): InitiativeFormValues {
  const added = Object.keys(members).filter(
    (id) => members[id] && !loaded.memberStaffIds.includes(id)
  );
  return {
    ...loaded,
    ...fields,
    memberStaffIds: [...loaded.memberStaffIds.filter((id) => members[id] !== false), ...added],
  };
}

/**
 * Adds the step from `shown` to `next`. Only that step is compared, so an earlier edit is kept
 * when a newer record happens to hold the same value. Setting a value back to the loaded one
 * drops the edit.
 */
export function recordEdits(
  edits: InitiativeEdits,
  loaded: InitiativeFormValues,
  next: InitiativeFormValues
): InitiativeEdits {
  const shown = applyEdits(loaded, edits);
  const { memberStaffIds: shownMembers, ...shownFields } = shown;
  const fields: Record<string, string> = { ...edits.fields };
  for (const field of Object.keys(shownFields) as PlainField[]) {
    if (next[field] === shown[field]) {
      continue;
    }
    if (next[field] === loaded[field]) {
      delete fields[field];
    } else {
      fields[field] = next[field];
    }
  }
  const members = { ...edits.members };
  for (const id of new Set([...shownMembers, ...next.memberStaffIds])) {
    const member = next.memberStaffIds.includes(id);
    if (member === shownMembers.includes(id)) {
      continue;
    }
    if (member === loaded.memberStaffIds.includes(id)) {
      delete members[id];
    } else {
      members[id] = member;
    }
  }
  return { fields: fields as InitiativeEdits["fields"], members };
}
