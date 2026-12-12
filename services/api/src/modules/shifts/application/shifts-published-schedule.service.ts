import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { SHIFTS_APP_ID, type PlannedShift, type RosterPeriod } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { TenantEntitlementService } from "../../platform/public";
import { addCivilDays } from "../domain/shift-interval";
import { staffShiftWindows, type ScheduleWindow } from "../domain/published-windows";
import {
  SHIFTS_REPOSITORY,
  type ShiftsRepositoryPort,
  type ShiftsScope,
} from "./ports/shifts-repository.port";
import { SHIFTS_STAFF_LINKS, type ShiftsStaffLinksPort } from "./ports/shifts-people.port";
import {
  SHIFTS_SETTINGS_REPOSITORY,
  type ShiftsSettingsRepositoryPort,
} from "./ports/shifts-settings.port";
import { currentShiftsSettings } from "./shifts-settings.usecase";

const dayMs = 86_400_000;
const rangeDaysMax = 62;
const isoDate = (instant: number) => new Date(instant).toISOString().slice(0, 10);

/**
 * Read model over the latest publication of every non-archived period. Draft rosters are never
 * read here, so editing a draft cannot change what Booking or staff see.
 */
@Injectable()
export class ShiftsPublishedSchedule {
  constructor(
    @Inject(SHIFTS_REPOSITORY) private readonly repo: ShiftsRepositoryPort,
    @Inject(SHIFTS_SETTINGS_REPOSITORY) private readonly settings: ShiftsSettingsRepositoryPort,
    @Inject(SHIFTS_STAFF_LINKS) private readonly links: ShiftsStaffLinksPort,
    private readonly entitlements: TenantEntitlementService
  ) {}

  /**
   * Shifts of the publications `periods` points at that may overlap the real interval `[from, to)`.
   * Publications are immutable, so the result always matches the versions in that one snapshot.
   */
  async publishedShifts(
    scope: ShiftsScope,
    snapshot: readonly RosterPeriod[],
    from: Date,
    to: Date,
    tx?: TransactionContext
  ): Promise<PlannedShift[]> {
    // Civil dates bound shift instants within (startDate - 1 day, endDate + 3 days) in UTC.
    const lower = addCivilDays(isoDate(from.getTime()), -3);
    const upper = addCivilDays(isoDate(to.getTime()), 1);
    const periods = snapshot.filter(
      (period) =>
        period.status !== "ARCHIVED" &&
        period.publishedVersion !== null &&
        period.startDate <= upper &&
        period.endDate >= lower
    );
    const shifts: PlannedShift[] = [];
    for (const period of periods) {
      const publication = await this.repo.getPublication(
        scope,
        period.id,
        period.publishedVersion ?? 0,
        tx
      );
      shifts.push(...(publication?.shifts ?? []));
    }
    return shifts;
  }

  /**
   * Booking read path. `null` leaves Booking unconstrained by Shifts: policy `NONE`, Shifts or
   * People disabled, or a resource no staff profile links to. Otherwise the staff member's
   * merged published shift windows within `[from, to)` (empty for archived or ambiguous links).
   * Tenants without Shifts never reach its settings. With Shifts enabled, a failed settings read
   * fails the Booking read too: the policy is unknown, so slots are not offered unconstrained.
   */
  async bookingWindows(
    scope: ShiftsScope,
    resourceId: string,
    from: Date,
    to: Date,
    tx?: TransactionContext
  ): Promise<ScheduleWindow[] | null> {
    const entitlement = await this.entitlements.getTenantEntitlement(scope.tenantId, tx);
    if (!entitlement.isAppEnabled(SHIFTS_APP_ID) || !entitlement.isAppEnabled("people")) {
      return null;
    }
    const policy = await currentShiftsSettings(this.settings, scope, tx);
    if (policy.bookingConstraint === "NONE") {
      return null;
    }
    const linked = (await this.links.links(scope, tx)).filter(
      (link) => link.resourceId === resourceId
    );
    if (linked.length === 0) {
      return null;
    }
    if (linked.length !== 1 || linked[0].archived) {
      return [];
    }
    if (!(from < to) || to.getTime() - from.getTime() > rangeDaysMax * dayMs) {
      throw new BadRequestException("Shift schedule ranges must be positive and at most 62 days");
    }
    return staffShiftWindows(
      await this.publishedShifts(scope, await this.repo.listPeriods(scope, tx), from, to, tx),
      linked[0].staffId,
      from,
      to
    );
  }
}
