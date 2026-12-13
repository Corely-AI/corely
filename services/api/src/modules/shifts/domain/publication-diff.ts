import type {
  MyShiftChange,
  PlannedShift,
  RosterChangeSummary,
  RosterPublication,
  RosterShiftChangeSet,
} from "@corely/contracts";

export type ShiftChangeKind = "added" | "removed" | "changed";

/**
 * One assignee-level change. `shift` is the current shift for `added`/`changed` and the previous
 * shift for `removed`. `staffId: null` means an open shift.
 */
export interface ShiftChange {
  kind: ShiftChangeKind;
  staffId: string | null;
  shift: PlannedShift;
}

/** The previous publication a new one is compared with (`null` before the first one). */
export type PublicationBaseline = Pick<RosterPublication, "version" | "shifts">;

const visibleFields = [
  "date",
  "startTime",
  "endTime",
  "startsAt",
  "endsAt",
  "label",
  "note",
] as const;

function sameSchedule(first: PlannedShift, second: PlannedShift): boolean {
  return visibleFields.every((field) => first[field] === second[field]);
}

/**
 * Deterministic shift-level difference, matched by shift id. A reassignment is `removed` for the
 * previous assignee and `added` for the new one; any other visible field change is `changed`.
 */
export function shiftChanges(
  previous: readonly PlannedShift[] | null,
  current: readonly PlannedShift[]
): ShiftChange[] {
  const before = new Map((previous ?? []).map((shift) => [shift.id, shift]));
  const changes: ShiftChange[] = [];
  for (const shift of current) {
    const earlier = before.get(shift.id);
    before.delete(shift.id);
    if (!earlier) {
      changes.push({ kind: "added", staffId: shift.staffId, shift });
    } else if (earlier.staffId !== shift.staffId) {
      changes.push({ kind: "removed", staffId: earlier.staffId, shift: earlier });
      changes.push({ kind: "added", staffId: shift.staffId, shift });
    } else if (!sameSchedule(earlier, shift)) {
      changes.push({ kind: "changed", staffId: shift.staffId, shift });
    }
  }
  for (const removed of before.values()) {
    changes.push({ kind: "removed", staffId: removed.staffId, shift: removed });
  }
  return changes;
}

const emptySet = (): RosterShiftChangeSet => ({ added: [], removed: [], changed: [] });
const sortSet = (set: RosterShiftChangeSet): RosterShiftChangeSet => ({
  added: [...set.added].sort(),
  removed: [...set.removed].sort(),
  changed: [...set.changed].sort(),
});

/** Change summary stored on a publication: ids only, sorted for stable comparison. */
export function summarizeRosterChanges(
  baseline: PublicationBaseline | null,
  current: readonly PlannedShift[]
): RosterChangeSummary {
  const byStaff = new Map<string, RosterShiftChangeSet>();
  const openShifts = emptySet();
  const totals = { added: 0, removed: 0, changed: 0 };
  for (const change of shiftChanges(baseline?.shifts ?? null, current)) {
    totals[change.kind] += 1;
    let target = openShifts;
    if (change.staffId !== null) {
      target = byStaff.get(change.staffId) ?? emptySet();
      byStaff.set(change.staffId, target);
    }
    target[change.kind].push(change.shift.id);
  }
  return {
    previousVersion: baseline?.version ?? null,
    staff: [...byStaff.entries()]
      .sort(([first], [second]) => first.localeCompare(second))
      .map(([staffId, set]) => ({ staffId, ...sortSet(set) })),
    openShifts: sortSet(openShifts),
    totals,
  };
}

/** Staff whose own shifts differ between the two shift lists, sorted. */
export function affectedStaffIds(summary: RosterChangeSummary): string[] {
  return summary.staff.map((entry) => entry.staffId);
}

/** One staff member's own published shifts with change markers and removed shifts. */
export function ownShiftChanges(
  staffId: string,
  previous: readonly PlannedShift[] | null,
  current: readonly PlannedShift[]
): {
  shifts: { shift: PlannedShift; change: MyShiftChange | null }[];
  removed: PlannedShift[];
} {
  const markers = new Map<string, MyShiftChange>();
  const removed: PlannedShift[] = [];
  for (const change of shiftChanges(previous, current)) {
    if (change.staffId !== staffId) {
      continue;
    }
    if (change.kind === "removed") {
      removed.push(change.shift);
    } else {
      markers.set(change.shift.id, change.kind === "added" ? "ADDED" : "CHANGED");
    }
  }
  return {
    shifts: current
      .filter((shift) => shift.staffId === staffId)
      .map((shift) => ({ shift, change: markers.get(shift.id) ?? null })),
    removed,
  };
}

export type PublicationDeliveryPlan =
  | { action: "deliver"; baselineVersion: number | null }
  | {
      action: "skip";
      reason: "unpublished" | "archived" | "superseded" | "unknown-version" | "delivered";
    };

/**
 * Decides whether a `shifts.roster.published` event still needs notifications. Only the latest
 * publication is delivered; older (late or replayed) events are skipped, and the latest one is
 * compared with the last delivered version so recipients converge on the latest schedule.
 */
export function planPublicationDelivery(input: {
  eventVersion: number;
  latestVersion: number | null;
  archived: boolean;
  lastDeliveredVersion: number | null;
}): PublicationDeliveryPlan {
  const { eventVersion, latestVersion, archived, lastDeliveredVersion } = input;
  if (latestVersion === null) {
    return { action: "skip", reason: "unpublished" };
  }
  if (archived) {
    return { action: "skip", reason: "archived" };
  }
  if (eventVersion < latestVersion) {
    return { action: "skip", reason: "superseded" };
  }
  if (eventVersion > latestVersion) {
    return { action: "skip", reason: "unknown-version" };
  }
  if (lastDeliveredVersion !== null && lastDeliveredVersion >= latestVersion) {
    return { action: "skip", reason: "delivered" };
  }
  return { action: "deliver", baselineVersion: lastDeliveredVersion };
}
