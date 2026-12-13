import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import {
  MY_SHIFTS_RANGE_DAYS_MAX,
  MyShiftsQuerySchema,
  ShiftsPermissions,
  type MyRosterPeriod,
  type MyShiftsView,
  type PlannedShift,
} from "@corely/contracts";
import { CLOCK_PORT_TOKEN, type ClockPort, type UseCaseContext } from "@corely/kernel";
import { ownShiftChanges } from "../domain/publication-diff";
import { addCivilDays, civilDayCount } from "../domain/shift-interval";
import { ShiftsAccessService } from "./shifts-access.service";
import { SHIFTS_REPOSITORY, type ShiftsRepositoryPort } from "./ports/shifts-repository.port";
import { SHIFTS_ACCOUNT_STAFF, type ShiftsAccountStaffPort } from "./ports/shifts-people.port";

const defaultRangeDays = 28;
const own = ({ id, date, startTime, endTime, startsAt, endsAt, label }: PlannedShift) => ({
  id,
  date,
  startTime,
  endTime,
  startsAt,
  endsAt,
  label,
});

/**
 * Staff self-service: the caller's own shifts from the latest publication of each non-archived
 * period. Drafts, open shifts and other staff members' assignments never leave this use case.
 */
@Injectable()
export class MyShiftsUseCase {
  constructor(
    @Inject(SHIFTS_REPOSITORY) private readonly repo: ShiftsRepositoryPort,
    @Inject(SHIFTS_ACCOUNT_STAFF) private readonly staff: ShiftsAccountStaffPort,
    private readonly access: ShiftsAccessService,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async list(query: unknown, ctx: UseCaseContext): Promise<MyShiftsView> {
    const auth = await this.access.authorize(ctx, [ShiftsPermissions.selfRead]);
    const input = MyShiftsQuerySchema.parse(query);
    const now = this.clock.now();
    const from = input.from ?? now.toISOString().slice(0, 10);
    const to = input.to ?? addCivilDays(from, defaultRangeDays - 1);
    const days = civilDayCount(from, to);
    if (days < 1 || days > MY_SHIFTS_RANGE_DAYS_MAX) {
      throw new BadRequestException(
        `The range must cover 1–${MY_SHIFTS_RANGE_DAYS_MAX} days ending on or after its start`
      );
    }
    const view: MyShiftsView = {
      linked: false,
      from,
      to,
      evaluatedAt: now.toISOString(),
      periods: [],
    };
    const profile = await this.staff.forAccount(auth.scope, auth.userId);
    if (!profile) {
      return view;
    }
    const inRange = (shift: PlannedShift) => shift.date >= from && shift.date <= to;
    const periods: MyRosterPeriod[] = [];
    for (const period of await this.repo.listPeriods(auth.scope)) {
      if (
        period.status === "ARCHIVED" ||
        period.publishedVersion === null ||
        period.startDate > to ||
        period.endDate < from
      ) {
        continue;
      }
      const latest = await this.repo.getPublication(auth.scope, period.id, period.publishedVersion);
      if (!latest) {
        continue;
      }
      const previous =
        latest.version > 1
          ? await this.repo.getPublication(auth.scope, period.id, latest.version - 1)
          : null;
      const changes = ownShiftChanges(profile.id, previous?.shifts ?? null, latest.shifts);
      const shifts = changes.shifts
        .filter(({ shift }) => inRange(shift))
        .map(({ shift, change }) => ({ ...own(shift), note: shift.note, change }));
      const removedShifts = changes.removed.filter(inRange).map(own);
      if (shifts.length === 0 && removedShifts.length === 0) {
        continue;
      }
      periods.push({
        periodId: period.id,
        name: period.name,
        timezone: latest.timezone,
        startDate: latest.startDate,
        endDate: latest.endDate,
        publishedVersion: latest.version,
        previousVersion: previous?.version ?? null,
        publishedAt: latest.publishedAt,
        shifts,
        removedShifts,
      });
    }
    periods.sort(
      (first, second) =>
        first.startDate.localeCompare(second.startDate) ||
        first.periodId.localeCompare(second.periodId)
    );
    return { ...view, linked: true, periods };
  }
}
