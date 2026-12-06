import { TIME_EXPORT_MAX_PERIODS, type TimePeriodSnapshot } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import {
  countedRecordIds,
  hasExportDelta,
  latestExport,
  type ExportItem,
} from "../domain/time-export";
import { periodKey, snapshotId } from "../domain/time-period";
import type { TimePeriodRepositoryPort } from "./ports/time-period-repository.port";
import type { TimeScope } from "./ports/time-repository.port";

type PeriodIdentity = Pick<TimePeriodSnapshot, "staffId" | "month">;
const keyOf = ({ staffId, month }: PeriodIdentity) => periodKey(staffId, month);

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
  blockedByPeriods: PeriodIdentity[];
  canOffset?: boolean;
};

export const canExport = (candidate: Candidate) => candidate.delta || candidate.attributionOnly;

/**
 * A closed cycle can be exported together. A one-way dependency must be settled first.
 * Larger groups can release a selected month through an explicit, separately confirmed offset.
 */
export async function planReconciliation(
  candidate: Candidate,
  getCandidate: (period: PeriodIdentity) => Promise<Candidate | null>,
  getDependencies: (snapshot: TimePeriodSnapshot) => Promise<PeriodIdentity[]>
): Promise<ExportPlan> {
  const root = keyOf(candidate.snapshot);
  const direct = await getDependencies(candidate.snapshot);
  const blocked: ExportPlan = {
    candidate,
    companions: [],
    blockedByMonths: [...new Set(direct.map(({ month }) => month))].sort(),
    blockedByPeriods: direct,
  };
  if (!direct.length || !canExport(candidate)) {
    return blocked;
  }
  const graph = new Map([[root, direct.map(keyOf)]]);
  const companions: Candidate[] = [];
  const pending = new Map(direct.map((period) => [keyOf(period), period]));
  for (const [key, period] of pending) {
    if (graph.has(key)) {
      continue;
    }
    if (graph.size >= TIME_EXPORT_MAX_PERIODS) {
      const previous = candidate.previous?.snapshot;
      return { ...blocked, canOffset: Boolean(previous && countedRecordIds(previous).size) };
    }
    const companion = await getCandidate(period);
    if (!companion || !canExport(companion)) {
      return blocked;
    }
    const next = await getDependencies(companion.snapshot);
    graph.set(key, next.map(keyOf));
    companions.push(companion);
    next.forEach((neighbor) => pending.set(keyOf(neighbor), neighbor));
  }
  const returnsToRoot = new Set([root]);
  for (let added = true; added; ) {
    const size = returnsToRoot.size;
    for (const [key, dependencies] of graph) {
      if (dependencies.some((target) => returnsToRoot.has(target))) {
        returnsToRoot.add(key);
      }
    }
    added = returnsToRoot.size > size;
  }
  return returnsToRoot.size === graph.size
    ? { candidate, companions, blockedByMonths: [], blockedByPeriods: [] }
    : blocked;
}

/** Find the record attribution of a paid period without replacing its actual batch or line references. */
export async function coveredAttribution(
  repo: TimePeriodRepositoryPort,
  scope: TimeScope,
  exported: TimePeriodSnapshot,
  tx?: TransactionContext
): Promise<TimePeriodSnapshot> {
  const period = await repo.period(scope, exported.staffId, exported.month, tx);
  for (
    let version = period?.latestApprovalVersion ?? 0;
    version > exported.approvalVersion;
    version--
  ) {
    const approved = await repo.snapshot(
      scope,
      snapshotId(exported.staffId, exported.month, version),
      tx
    );
    if (
      approved?.content.timeZone === exported.content.timeZone &&
      !hasExportDelta(approved, exported)
    ) {
      return approved;
    }
  }
  return exported;
}

/** Resolve only prior periods whose approval history contains a selected counted record. */
export function outstandingExports(
  repo: TimePeriodRepositoryPort,
  scope: TimeScope,
  timeZone: string,
  requireSnapshot: (id: string) => Promise<TimePeriodSnapshot>,
  tx?: TransactionContext
) {
  const headers = new Map<string, ReturnType<TimePeriodRepositoryPort["exportHeaders"]>>();
  const attributions = new Map<string, Promise<Set<string>>>();
  const attributionFor = async ({ staffId, month }: PeriodIdentity) => {
    let batches = headers.get(month);
    if (!batches) {
      batches = repo.exportHeaders(scope, month, tx);
      headers.set(month, batches);
    }
    const delivered = latestExport(await batches, staffId);
    if (!delivered || delivered.offset || delivered.timeZone === timeZone) {
      return new Set<string>();
    }
    const snapshot = await requireSnapshot(delivered.snapshotId);
    return countedRecordIds(await coveredAttribution(repo, scope, snapshot, tx));
  };

  return async (snapshot: TimePeriodSnapshot): Promise<PeriodIdentity[]> => {
    const counted = countedRecordIds(snapshot);
    const periods = await repo.periodsWithSnapshotRecords(scope, [...counted], tx);
    const possible = new Map(periods.map((period) => [keyOf(period), period]));
    possible.delete(keyOf(snapshot));
    const matches = await Promise.all(
      [...possible].map(async ([key, period]) => {
        let attribution = attributions.get(key);
        if (!attribution) {
          attribution = attributionFor(period);
          attributions.set(key, attribution);
        }
        return [...(await attribution)].some((id) => counted.has(id)) ? period : null;
      })
    );
    return matches.filter((period): period is PeriodIdentity => period !== null);
  };
}
