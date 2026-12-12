import { ValidationError } from "@corely/kernel";
export const literalSearchPattern = (value: string) => value.replace(/[\\%_]/g, "\\$&");
export type SearchMatch = "EXACT" | "PREFIX" | "CONTAINS";
/** Bound the hydrated candidate set while selecting exact matches before broad matches. */
export async function prioritySearchIds(
  limit: number,
  read: (
    match: SearchMatch,
    excluded: readonly string[],
    remaining: number
  ) => Promise<{ id: string }[]>
): Promise<string[]> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new ValidationError("Invalid search candidate limit");
  }
  const ids: string[] = [];
  for (const match of ["EXACT", "PREFIX", "CONTAINS"] as const) {
    if (ids.length >= limit) {
      break;
    }
    const rows = await read(match, ids, limit - ids.length);
    for (const row of rows) {
      if (!ids.includes(row.id) && ids.length < limit) {
        ids.push(row.id);
      }
    }
  }
  return ids;
}
