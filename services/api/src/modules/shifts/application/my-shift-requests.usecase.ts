import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  MY_SHIFTS_RANGE_DAYS_MAX,
  MyOpenShiftsQuerySchema,
  ShiftsPermissions,
  SwapOptionsQuerySchema,
  type ClaimableShift,
  type ClaimableShiftList,
  type PlannedShift,
  type RosterPeriod,
  type RosterPublication,
  type ShiftRequestShift,
  type SwapOptions,
} from "@corely/contracts";
import { CLOCK_PORT_TOKEN, type ClockPort, type UseCaseContext } from "@corely/kernel";
import {
  BLOCKING_SHIFT_CONFLICTS,
  evaluateShiftConflicts,
  isEligible,
  type RosterShiftRef,
} from "../domain/shift-conflicts";
import { addCivilDays, civilDayCount } from "../domain/shift-interval";
import type { TimeWindow } from "../domain/time-windows";
import { ShiftConflictService } from "./shift-conflict.service";
import { ShiftsAccessService } from "./shifts-access.service";
import {
  SHIFTS_REPOSITORY,
  type ShiftsRepositoryPort,
  type ShiftsScope,
} from "./ports/shifts-repository.port";
import { SHIFTS_ACCOUNT_STAFF, type ShiftsAccountStaffPort } from "./ports/shifts-people.port";
import { SHIFTS_STAFF_DIRECTORY, type ShiftsStaffDirectoryPort } from "./ports/shifts-staff.port";

const defaultRangeDays = 28;
const view = ({ id, date, startTime, endTime, startsAt, endsAt, label }: PlannedShift) => ({
  id,
  date,
  startTime,
  endTime,
  startsAt,
  endsAt,
  label,
});
type Published = { period: RosterPeriod; publication: RosterPublication };

/**
 * Staff self-service for SHIFT-04: published open shifts the caller could claim and the
 * colleagues a swap could involve. Reads latest publications only — never drafts — and
 * evaluates availability for the caller alone, so nobody learns a colleague's absences.
 */
@Injectable()
export class MyShiftRequestsUseCase {
  constructor(
    @Inject(SHIFTS_REPOSITORY) private readonly repo: ShiftsRepositoryPort,
    @Inject(SHIFTS_ACCOUNT_STAFF) private readonly staff: ShiftsAccountStaffPort,
    @Inject(SHIFTS_STAFF_DIRECTORY) private readonly directory: ShiftsStaffDirectoryPort,
    private readonly access: ShiftsAccessService,
    private readonly conflicts: ShiftConflictService,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  /** `GET /shifts/me/open-shifts` — requires `shifts.self.read`. */
  async openShifts(query: unknown, ctx: UseCaseContext): Promise<ClaimableShiftList> {
    const auth = await this.access.authorize(ctx, [ShiftsPermissions.selfRead]);
    const input = MyOpenShiftsQuerySchema.parse(query);
    const now = this.clock.now();
    const from = input.from ?? now.toISOString().slice(0, 10);
    const to = input.to ?? addCivilDays(from, defaultRangeDays - 1);
    const days = civilDayCount(from, to);
    if (days < 1 || days > MY_SHIFTS_RANGE_DAYS_MAX) {
      throw new BadRequestException(
        `The range must cover 1–${MY_SHIFTS_RANGE_DAYS_MAX} days ending on or after its start`
      );
    }
    const result: ClaimableShiftList = {
      linked: false,
      from,
      to,
      evaluatedAt: now.toISOString(),
      items: [],
    };
    const profile = await this.staff.forAccount(auth.scope, auth.userId);
    if (!profile) {
      return result;
    }
    const published = await this.latestPublications(auth.scope);
    const candidates = published.flatMap(({ period, publication }) =>
      publication.shifts
        .filter(
          (shift) =>
            shift.staffId === null &&
            shift.date >= from &&
            shift.date <= to &&
            Date.parse(shift.startsAt) > now.getTime() &&
            isEligible(period.eligibility, shift.label, profile.id)
        )
        .map((shift) => ({ shift, period, publication }))
    );
    if (candidates.length === 0) {
      return { ...result, linked: true };
    }
    const windows: TimeWindow[] = candidates.map(({ shift }) => ({
      startAt: shift.startsAt,
      endAt: shift.endsAt,
    }));
    const facts = await this.conflicts.staffFacts(auth.scope, new Map([[profile.id, windows]]));
    const rosterShifts: RosterShiftRef[] = published.flatMap(({ period, publication }) =>
      publication.shifts.map((shift) => ({ ...shift, periodId: period.id }))
    );
    const items: ClaimableShift[] = [];
    for (const { shift, period, publication } of candidates) {
      const conflicts = evaluateShiftConflicts({
        shift,
        periodId: period.id,
        staffId: profile.id,
        rosterShifts,
        eligibility: period.eligibility,
        staff: facts.get(profile.id) ?? null,
      });
      if (conflicts.some((conflict) => BLOCKING_SHIFT_CONFLICTS.has(conflict.code))) {
        continue;
      }
      items.push({
        periodId: period.id,
        periodName: period.name,
        timezone: publication.timezone,
        publicationVersion: publication.version,
        shift: view(shift),
        warnings: [...new Set(conflicts.map((conflict) => conflict.code))],
      });
    }
    items.sort(
      (first, second) =>
        first.shift.startsAt.localeCompare(second.shift.startsAt) ||
        first.shift.id.localeCompare(second.shift.id)
    );
    return { ...result, linked: true, items };
  }

  /** `GET /shifts/me/swap-options?periodId&shiftId` — the caller's own upcoming shift only. */
  async swapOptions(query: unknown, ctx: UseCaseContext): Promise<SwapOptions> {
    const auth = await this.access.authorize(ctx, [ShiftsPermissions.selfRead]);
    const input = SwapOptionsQuerySchema.parse(query);
    const now = this.clock.now();
    const profile = await this.staff.forAccount(auth.scope, auth.userId);
    const period = await this.repo.getPeriod(auth.scope, input.periodId);
    const publication =
      profile && period?.publishedVersion && period.status !== "ARCHIVED"
        ? await this.repo.getPublication(auth.scope, period.id, period.publishedVersion)
        : null;
    const upcoming = (shift: PlannedShift) => Date.parse(shift.startsAt) > now.getTime();
    const own = publication?.shifts.find(
      (shift) => shift.id === input.shiftId && shift.staffId === profile?.id && upcoming(shift)
    );
    if (!profile || !period || !publication || !own) {
      throw new NotFoundException("Shift not found among your upcoming published shifts");
    }
    const colleagues = (await this.directory.list(auth.scope))
      .filter(
        (fact) =>
          fact.id !== profile.id &&
          !fact.archivedAt &&
          isEligible(period.eligibility, own.label, fact.id)
      )
      .map((fact) => ({
        staffId: fact.id,
        displayName: fact.displayName,
        shifts: publication.shifts
          .filter(
            (shift) =>
              shift.staffId === fact.id &&
              upcoming(shift) &&
              isEligible(period.eligibility, shift.label, profile.id)
          )
          .map((shift): ShiftRequestShift => view(shift)),
      }))
      .sort(
        (first, second) =>
          first.displayName.localeCompare(second.displayName) ||
          first.staffId.localeCompare(second.staffId)
      );
    return {
      periodId: period.id,
      publicationVersion: publication.version,
      shift: view(own),
      evaluatedAt: now.toISOString(),
      colleagues,
    };
  }

  private async latestPublications(scope: ShiftsScope): Promise<Published[]> {
    const published: Published[] = [];
    for (const period of await this.repo.listPeriods(scope)) {
      if (period.status === "ARCHIVED" || period.publishedVersion === null) {
        continue;
      }
      const publication = await this.repo.getPublication(scope, period.id, period.publishedVersion);
      if (publication) {
        published.push({ period, publication });
      }
    }
    return published;
  }
}
