import { ConflictException, Inject, Injectable } from "@nestjs/common";
import type { PlannedShift, RosterPeriod, ShiftConflict } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import {
  assignmentDecision,
  evaluateShiftConflicts,
  type RosterShiftRef,
  type StaffAvailabilityFacts,
} from "../domain/shift-conflicts";
import { mergeWindows, type TimeWindow } from "../domain/time-windows";
import {
  SHIFTS_REPOSITORY,
  type ShiftsRepositoryPort,
  type ShiftsScope,
} from "./ports/shifts-repository.port";
import {
  SHIFTS_STAFF_AVAILABILITY,
  type ShiftsStaffAvailabilityPort,
  type ShiftsStaffAvailabilityFact,
} from "./ports/shifts-staff-availability.port";
import { SHIFTS_STAFF_DIRECTORY, type ShiftsStaffDirectoryPort } from "./ports/shifts-staff.port";

const dayMs = 86_400_000;
const maxPeopleRanges = 600;
const windowOf = (shift: Pick<PlannedShift, "startsAt" | "endsAt">): TimeWindow => ({
  startAt: shift.startsAt,
  endAt: shift.endsAt,
});

/** Splits merged ranges so each stays within People's 62-day lookup bound. */
function boundedRanges(windows: readonly TimeWindow[]): TimeWindow[] {
  return mergeWindows(windows).flatMap((window) => {
    const parts: TimeWindow[] = [];
    let start = Date.parse(window.startAt);
    const end = Date.parse(window.endAt);
    while (start < end) {
      const next = Math.min(end, start + 31 * dayMs);
      parts.push({ startAt: new Date(start).toISOString(), endAt: new Date(next).toISOString() });
      start = next;
    }
    return parts;
  });
}

/**
 * Gathers neutral People facts and roster shifts, then applies the pure conflict engine. All
 * assignment paths (assign command, shift add/edit, candidates, coverage) use this service so
 * the same rules apply everywhere. Inside a command, call it after the Shifts lock and pass the
 * transaction so the People lock order (Shifts, then People) is kept.
 */
@Injectable()
export class ShiftConflictService {
  constructor(
    @Inject(SHIFTS_REPOSITORY) private readonly repo: ShiftsRepositoryPort,
    @Inject(SHIFTS_STAFF_DIRECTORY) private readonly directory: ShiftsStaffDirectoryPort,
    @Inject(SHIFTS_STAFF_AVAILABILITY) private readonly availability: ShiftsStaffAvailabilityPort
  ) {}

  /** Assigned shifts of other non-archived periods overlapping `period`'s shifts in time. */
  async otherPeriodShifts(
    scope: ShiftsScope,
    period: RosterPeriod,
    tx?: TransactionContext
  ): Promise<RosterShiftRef[]> {
    const periods = await this.repo.listPeriods(scope, tx);
    return periods
      .filter((other) => other.id !== period.id && other.status !== "ARCHIVED")
      .flatMap((other) =>
        other.shifts
          .filter((shift) => shift.staffId !== null)
          .map((shift) => ({ ...shift, periodId: other.id }))
      );
  }

  /** Facts per staff id for the given time ranges; unknown staff are left out of the map. */
  async staffFacts(
    scope: ShiftsScope,
    ranges: ReadonlyMap<string, readonly TimeWindow[]>,
    tx?: TransactionContext
  ): Promise<Map<string, StaffAvailabilityFacts>> {
    const directory = new Map(
      (await this.directory.list(scope, tx)).map((fact) => [fact.id, fact])
    );
    const facts = new Map<string, StaffAvailabilityFacts>();
    for (const [staffId, windows] of ranges) {
      const staff = directory.get(staffId);
      if (!staff) {
        continue;
      }
      const ranges = boundedRanges(windows);
      const lookups: ShiftsStaffAvailabilityFact[] = [
        await this.availability.forStaff(scope, staffId, ranges.slice(0, maxPeopleRanges), tx),
      ];
      for (let index = maxPeopleRanges; index < ranges.length; index += maxPeopleRanges) {
        lookups.push(
          await this.availability.forStaff(
            scope,
            staffId,
            ranges.slice(index, index + maxPeopleRanges),
            tx
          )
        );
      }
      const blocks = new Map(
        lookups.flatMap((lookup) =>
          lookup.unavailableBlocks.map(
            (block) =>
              [JSON.stringify([block.sourceId, block.startAt, block.endAt]), block] as const
          )
        )
      );
      facts.set(staffId, {
        staffId,
        active: !staff.archivedAt,
        patternConfigured: lookups.some((lookup) => lookup.patternConfigured),
        workingWindows: mergeWindows(lookups.flatMap((lookup) => lookup.workingWindows)),
        effectiveWindows: mergeWindows(lookups.flatMap((lookup) => lookup.effectiveWindows)),
        unavailableBlocks: [...blocks.values()],
      });
    }
    return facts;
  }

  /** Conflicts of assigning `staffId` to `shift` within `period`'s working draft. */
  async conflictsFor(
    scope: ShiftsScope,
    period: RosterPeriod,
    shift: PlannedShift,
    staffId: string,
    tx?: TransactionContext
  ): Promise<ShiftConflict[]> {
    const facts = await this.staffFacts(scope, new Map([[staffId, [windowOf(shift)]]]), tx);
    const rosterShifts: RosterShiftRef[] = [
      ...period.shifts.map((candidate) => ({ ...candidate, periodId: period.id })),
      ...(await this.otherPeriodShifts(scope, period, tx)),
    ];
    return evaluateShiftConflicts({
      shift,
      periodId: period.id,
      staffId,
      rosterShifts,
      eligibility: period.eligibility,
      staff: facts.get(staffId) ?? null,
    });
  }

  /**
   * Rejects an assignment with blocking conflicts (409 `Shifts:ASSIGNMENT_BLOCKED`) or with
   * unacknowledged warnings (409 `Shifts:WARNINGS_UNACKNOWLEDGED`). The error `data.conflicts`
   * lists neutral explanations only. Returns the accepted conflicts (warnings) for auditing.
   */
  async assertAssignment(
    scope: ShiftsScope,
    period: RosterPeriod,
    shift: PlannedShift,
    staffId: string,
    acknowledgeWarnings: boolean,
    tx: TransactionContext
  ): Promise<ShiftConflict[]> {
    const conflicts = await this.conflictsFor(scope, period, shift, staffId, tx);
    const decision = assignmentDecision(conflicts, acknowledgeWarnings);
    if (decision === "BLOCKED") {
      throw new ConflictException({
        message: "The assignment conflicts with roster or availability rules",
        code: "Shifts:ASSIGNMENT_BLOCKED",
        details: { conflicts },
      });
    }
    if (decision === "WARNINGS_UNACKNOWLEDGED") {
      throw new ConflictException({
        message: "Review and acknowledge the assignment warnings before saving",
        code: "Shifts:WARNINGS_UNACKNOWLEDGED",
        details: { conflicts },
      });
    }
    return conflicts;
  }
}
