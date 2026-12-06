import { TIME_EXPORT_MAX_PERIODS, type TimePeriodSnapshot } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { countedRecordIds, hasExportDelta, type ExportItem } from "../domain/time-export";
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
    ? { candidate, companions, blockedByMonths: [] }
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

/** Index outstanding prior-zone record attribution within this export operation. */
export async function outstandingExports(
  repo: TimePeriodRepositoryPort,
  scope: TimeScope,
  timeZone: string,
  requireSnapshot: (id: string) => Promise<TimePeriodSnapshot>,
  tx?: TransactionContext
) {
  const latest = new Map<
    string,
    { sequence: number; snapshotId: string; offset?: true; timeZone: string }
  >();
  for (const batch of await repo.exportHeaders(scope, tx)) {
    for (const period of batch.periods) {
      const key = periodKey(period.staffId, batch.month);
      if ((latest.get(key)?.sequence ?? 0) < batch.sequence) {
        latest.set(key, {
          sequence: batch.sequence,
          snapshotId: period.snapshotId,
          offset: batch.offset,
          timeZone: batch.timeZone,
        });
      }
    }
  }
  const byRecord = new Map<string, Map<string, PeriodIdentity>>();
  for (const [key, batch] of latest) {
    if (batch.offset || batch.timeZone === timeZone) {
      continue;
    }
    const snapshot = await coveredAttribution(
      repo,
      scope,
      await requireSnapshot(batch.snapshotId),
      tx
    );
    const identity = { staffId: snapshot.staffId, month: snapshot.month };
    for (const id of countedRecordIds(snapshot)) {
      const periods = byRecord.get(id) ?? new Map<string, PeriodIdentity>();
      periods.set(key, identity);
      byRecord.set(id, periods);
    }
  }
  return (snapshot: TimePeriodSnapshot): PeriodIdentity[] => {
    const dependencies = new Map<string, PeriodIdentity>();
    for (const id of countedRecordIds(snapshot)) {
      for (const [key, period] of byRecord.get(id) ?? []) {
        if (key !== keyOf(snapshot)) {
          dependencies.set(key, period);
        }
      }
    }
    return [...dependencies.values()];
  };
}
