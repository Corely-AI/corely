import { Inject, Injectable, Optional } from "@nestjs/common";
import type { StaffLinkScope } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { StaffAvailabilityConstraintService } from "../../../people/public";
import {
  BOOKING_STAFF_SCHEDULE,
  type BookingStaffSchedulePort,
} from "../../application/ports/booking-staff-schedule.port";
import { intersectStaffWindows, type StaffWindow } from "../../domain/staff-window-intersection";

/**
 * Reservable windows of a staff-linked resource: People availability, intersected with the
 * published staff schedule only when that schedule constrains Booking. When the schedule returns
 * `null` (Shifts policy `NONE`, Shifts disabled or no schedule port) the People result is
 * returned unchanged.
 */
@Injectable()
export class BookingStaffWindows {
  constructor(
    @Inject(StaffAvailabilityConstraintService)
    private readonly people: Pick<
      StaffAvailabilityConstraintService,
      "windows" | "absenceVersions"
    >,
    @Optional()
    @Inject(BOOKING_STAFF_SCHEDULE)
    private readonly schedule?: BookingStaffSchedulePort
  ) {}

  absenceVersions(...args: Parameters<StaffAvailabilityConstraintService["absenceVersions"]>) {
    return this.people.absenceVersions(...args);
  }

  async windows(
    scope: StaffLinkScope,
    resourceId: string,
    from: Date,
    to: Date,
    tx?: TransactionContext
  ): Promise<StaffWindow[] | null> {
    const available = await this.people.windows(scope, resourceId, from, to, tx);
    const scheduled = this.schedule
      ? await this.schedule.bookingWindows(scope, resourceId, from, to, tx)
      : null;
    if (scheduled === null) {
      return available;
    }
    return intersectStaffWindows(
      available ?? [{ startAt: from.toISOString(), endAt: to.toISOString() }],
      scheduled
    );
  }
}
