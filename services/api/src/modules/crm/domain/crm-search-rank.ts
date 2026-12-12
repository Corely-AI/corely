import type { CrmSearchHit } from "@corely/contracts";
export type ResolvedCrmRecord = { hit: CrmSearchHit; terms: string[] };
export function rankCrmRecord(record: ResolvedCrmRecord, query: string) {
  const q = query.trim().toLowerCase();
  const title = record.hit.title.toLowerCase();
  let score = title === q ? 0 : title.startsWith(q) ? 1 : title.includes(q) ? 2 : 9;
  let match: string | undefined;
  for (const term of record.terms) {
    const value = term.toLowerCase();
    const rank = value === q ? 3 : value.startsWith(q) ? 4 : value.includes(q) ? 5 : 9;
    if (rank < score) {
      score = rank;
      match = term;
    }
  }
  if (score === 9) {
    return null;
  }
  const start = match ? Math.max(0, match.toLowerCase().indexOf(q) - 35) : 0;
  return { score, hit: { ...record.hit, context: match ? match.slice(start, start + 180) : null } };
}
export function navigationKey(target: CrmSearchHit["target"]) {
  return JSON.stringify(target);
}
