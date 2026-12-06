import { Inject, Injectable } from "@nestjs/common";
import type { RosterCoverage, ShiftCandidate, ShiftCandidateList } from "@corely/contracts";
import { CLOCK_PORT_TOKEN, type ClockPort, type UseCaseContext } from "@corely/kernel";
import { findShift } from "../domain/roster-period";
import { evaluateRosterCoverage } from "../domain/roster-coverage";
import {
  evaluateShiftConflicts,
  hasBlockingConflict,
  isEligible,
  type RosterShiftRef,
} from "../domain/shift-conflicts";
import type { TimeWindow } from "../domain/time-windows";
import { mapRuleViolations } from "./shifts-command-runner";
import { RosterPermissionSets, ShiftsAccessService } from "./shifts-access.service";
import { ShiftConflictService } from "./shift-conflict.service";
import { requirePeriod } from "./roster-support";
import { SHIFTS_REPOSITORY, type ShiftsRepositoryPort } from "./ports/shifts-repository.port";
import { SHIFTS_STAFF_DIRECTORY, type ShiftsStaffDirectoryPort } from "./ports/shifts-staff.port";

/**
 * Read models for coverage gaps and assignment candidates. Deterministic rules only; no AI
 * allocation, ranking or scoring of people.
 */
@Injectable()
export class RosterCoverageUseCase {
  constructor(
    @Inject(SHIFTS_REPOSITORY) private readonly repo: ShiftsRepositoryPort,
    @Inject(SHIFTS_STAFF_DIRECTORY) private readonly directory: ShiftsStaffDirectoryPort,
    private readonly access: ShiftsAccessService,
    private readonly conflicts: ShiftConflictService,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  /** `GET /shifts/periods/:id/coverage` — requires `shifts.roster.read`. */
  async coverage(periodId: string, ctx: UseCaseContext): Promise<RosterCoverage> {
    const auth = await this.access.authorize(ctx, RosterPermissionSets.read);
    const period = await requirePeriod(this.repo, auth.scope, periodId);
    const ranges = new Map<string, TimeWindow[]>();
    for (const shift of period.shifts) {
      if (shift.staffId) {
        ranges.set(shift.staffId, [
          ...(ranges.get(shift.staffId) ?? []),
          { startAt: shift.startsAt, endAt: shift.endsAt },
        ]);
      }
    }
    const [staff, otherShifts] = await Promise.all([
      this.conflicts.staffFacts(auth.scope, ranges),
      this.conflicts.otherPeriodShifts(auth.scope, period),
    ]);
    return evaluateRosterCoverage({
      period,
      staff,
      otherShifts,
      evaluatedAt: this.clock.now().toISOString(),
    });
  }

  /**
   * `GET /shifts/periods/:id/shifts/:shiftId/candidates` — requires read and manage, because it
   * only serves assignment. Active staff with neutral conflict explanations; archived staff are
   * listed only when currently assigned.
   */
  async candidates(
    periodId: string,
    shiftId: string,
    ctx: UseCaseContext
  ): Promise<ShiftCandidateList> {
    const auth = await this.access.authorize(ctx, RosterPermissionSets.manage);
    const period = await requirePeriod(this.repo, auth.scope, periodId);
    const shift = await mapRuleViolations(async () => findShift(period, shiftId));
    const people = (await this.directory.list(auth.scope)).filter(
      (fact) => !fact.archivedAt || fact.id === shift.staffId
    );
    const window = [{ startAt: shift.startsAt, endAt: shift.endsAt }];
    const facts = await this.conflicts.staffFacts(
      auth.scope,
      new Map(people.map((fact) => [fact.id, window]))
    );
    const rosterShifts: RosterShiftRef[] = [
      ...period.shifts.map((candidate) => ({ ...candidate, periodId: period.id })),
      ...(await this.conflicts.otherPeriodShifts(auth.scope, period)),
    ];
    const items: ShiftCandidate[] = people.map((fact) => {
      const conflicts = evaluateShiftConflicts({
        shift,
        periodId: period.id,
        staffId: fact.id,
        rosterShifts,
        eligibility: period.eligibility,
        staff: facts.get(fact.id) ?? null,
      });
      return {
        staffId: fact.id,
        displayName: fact.displayName,
        current: fact.id === shift.staffId,
        eligible: isEligible(period.eligibility, shift.label, fact.id),
        assignable: !hasBlockingConflict(conflicts),
        conflicts,
      };
    });
    const rank = (item: ShiftCandidate) =>
      !item.assignable ? 2 : item.conflicts.length > 0 ? 1 : 0;
    // Grouped by rule outcome, then alphabetically: a deterministic list, not a ranking of people.
    items.sort(
      (first, second) =>
        rank(first) - rank(second) ||
        first.displayName.localeCompare(second.displayName) ||
        first.staffId.localeCompare(second.staffId)
    );
    return {
      periodId: period.id,
      periodVersion: period.version,
      shiftId: shift.id,
      evaluatedAt: this.clock.now().toISOString(),
      items,
    };
  }
}
