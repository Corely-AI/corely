import { TIME_EXPORT_MAX_PERIODS, type TimePeriodSnapshot } from "@corely/contracts";
import type { ExportItem } from "../domain/time-export";

export type Candidate = {
  snapshot: TimePeriodSnapshot;
  previous: ExportItem["previous"];
  delta: boolean;
  attributionOnly: boolean;
};

export type ExportPlan = {
  candidate: Candidate;
  companions: Candidate[];
  blockedByMonths: string[];
};

export const canExport = (candidate: Candidate) => candidate.delta || candidate.attributionOnly;

/**
 * Only a closed cycle can be exported together. A one-way dependency must be settled in
 * the originating month first. Every companion needs a current, independently approved snapshot.
 */
export async function planReconciliation(
  candidate: Candidate,
  getCandidate: (month: string) => Promise<Candidate | null>,
  getDependencies: (snapshot: TimePeriodSnapshot) => Promise<string[]>
): Promise<ExportPlan> {
  const root = candidate.snapshot.month;
  const direct = await getDependencies(candidate.snapshot);
  const blocked: ExportPlan = { candidate, companions: [], blockedByMonths: direct };
  if (!direct.length) {
    return blocked;
  }
  if (!canExport(candidate)) {
    return blocked;
  }
  const graph = new Map([[root, direct]]);
  const companions = new Map<string, Candidate>();
  const pending = new Set(direct);
  for (const month of pending) {
    if (graph.has(month)) {
      continue;
    }
    if (graph.size >= TIME_EXPORT_MAX_PERIODS) {
      return blocked;
    }
    const companion = await getCandidate(month);
    if (!companion || !canExport(companion)) {
      return blocked;
    }
    const next = await getDependencies(companion.snapshot);
    graph.set(month, next);
    companions.set(month, companion);
    next.forEach((neighbor) => pending.add(neighbor));
  }
  // A branch that cannot reach the requested month is an upstream prerequisite, not a cycle.
  const returnsToRoot = new Set([root]);
  for (let added = true; added; ) {
    const size = returnsToRoot.size;
    for (const [month, dependencies] of graph) {
      if (dependencies.some((target) => returnsToRoot.has(target))) {
        returnsToRoot.add(month);
      }
    }
    added = returnsToRoot.size > size;
  }
  return returnsToRoot.size === graph.size
    ? { candidate, companions: [...companions.values()], blockedByMonths: [] }
    : blocked;
}
