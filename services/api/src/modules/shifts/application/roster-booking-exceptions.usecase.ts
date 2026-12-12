import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  SHIFTS_BOOKING_EXCEPTIONS_MAX,
  type RosterPeriod,
  type ShiftsBookingException,
  type ShiftsBookingExceptionList,
} from "@corely/contracts";
import { CLOCK_PORT_TOKEN, type ClockPort, type UseCaseContext } from "@corely/kernel";
import { addCivilDays, zonedInstant } from "../domain/shift-interval";
import { coversInterval, staffShiftWindows } from "../domain/published-windows";
import { RosterPermissionSets, ShiftsAccessService } from "./shifts-access.service";
import { ShiftsPublishedSchedule } from "./shifts-published-schedule.service";
import { currentShiftsSettings } from "./shifts-settings.usecase";
import { SHIFTS_REPOSITORY, type ShiftsRepositoryPort } from "./ports/shifts-repository.port";
import { SHIFTS_STAFF_LINKS, type ShiftsStaffLinksPort } from "./ports/shifts-people.port";
import {
  SHIFTS_BOOKING_COMMITMENTS,
  type ShiftsBookingCommitmentsPort,
} from "./ports/shifts-booking.port";
import {
  SHIFTS_SETTINGS_REPOSITORY,
  type ShiftsSettingsRepositoryPort,
} from "./ports/shifts-settings.port";

/** Start of a civil day; a nonexistent midnight (DST gap) falls back to 01:00. */
function dayStart(date: string, timezone: string): number {
  return zonedInstant(date, "00:00", timezone) ?? zonedInstant(date, "01:00", timezone) ?? 0;
}

export function periodBounds(period: Pick<RosterPeriod, "startDate" | "endDate" | "timezone">) {
  return {
    start: dayStart(period.startDate, period.timezone),
    end: dayStart(addCivilDays(period.endDate, 1), period.timezone),
  };
}

/**
 * Lists current and future Booking commitments of staff-linked resources in a period that no
 * latest published shift covers. Read-only: nothing is cancelled, moved or notified.
 */
@Injectable()
export class RosterBookingExceptionsUseCase {
  constructor(
    @Inject(SHIFTS_REPOSITORY) private readonly repo: ShiftsRepositoryPort,
    @Inject(SHIFTS_SETTINGS_REPOSITORY) private readonly settings: ShiftsSettingsRepositoryPort,
    @Inject(SHIFTS_STAFF_LINKS) private readonly links: ShiftsStaffLinksPort,
    @Inject(SHIFTS_BOOKING_COMMITMENTS) private readonly booking: ShiftsBookingCommitmentsPort,
    private readonly schedule: ShiftsPublishedSchedule,
    private readonly access: ShiftsAccessService,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async list(periodId: string, ctx: UseCaseContext): Promise<ShiftsBookingExceptionList> {
    const auth = await this.access.authorize(ctx, RosterPermissionSets.read);
    // One snapshot supplies the version label and the evaluated shifts, so a publication that
    // commits meanwhile cannot mix two versions in one response.
    const periods = await this.repo.listPeriods(auth.scope);
    const period = periods.find((candidate) => candidate.id === periodId);
    if (!period) {
      throw new NotFoundException("Roster period not found");
    }
    const { bookingConstraint } = await currentShiftsSettings(this.settings, auth.scope);
    const now = this.clock.now();
    const result: ShiftsBookingExceptionList = {
      periodId,
      publishedVersion: period.publishedVersion,
      bookingConstraint,
      evaluatedAt: now.toISOString(),
      items: [],
      truncated: false,
    };
    const bounds = periodBounds(period);
    const from = new Date(Math.max(bounds.start, now.getTime()));
    const to = new Date(bounds.end);
    if (period.publishedVersion === null || period.status === "ARCHIVED" || from >= to) {
      return result;
    }
    const shifts = await this.schedule.publishedShifts(auth.scope, periods, from, to);
    const items: ShiftsBookingException[] = [];
    const linked = await this.links.links(auth.scope);
    for (const link of linked) {
      if (!link.resourceId) {
        continue;
      }
      const commitments = (await this.booking.commitments(auth.scope, link.resourceId, now)).filter(
        (commitment) =>
          Date.parse(commitment.startAt) < to.getTime() &&
          Date.parse(commitment.endAt) > from.getTime()
      );
      if (commitments.length === 0) {
        continue;
      }
      // Windows reach a day beyond the period so overnight shifts still cover their bookings.
      const windows = link.archived
        ? []
        : staffShiftWindows(
            shifts,
            link.staffId,
            new Date(bounds.start - 86_400_000),
            new Date(bounds.end + 86_400_000)
          );
      for (const commitment of commitments) {
        if (!coversInterval(windows, new Date(commitment.startAt), new Date(commitment.endAt))) {
          items.push({
            staffId: link.staffId,
            staffDisplayName: link.displayName,
            commitmentId: commitment.id,
            kind: commitment.kind,
            startAt: commitment.startAt,
            endAt: commitment.endAt,
          });
        }
      }
    }
    items.sort(
      (first, second) =>
        first.startAt.localeCompare(second.startAt) ||
        first.staffId.localeCompare(second.staffId) ||
        first.commitmentId.localeCompare(second.commitmentId)
    );
    return {
      ...result,
      items: items.slice(0, SHIFTS_BOOKING_EXCEPTIONS_MAX),
      truncated: items.length > SHIFTS_BOOKING_EXCEPTIONS_MAX,
    };
  }
}
