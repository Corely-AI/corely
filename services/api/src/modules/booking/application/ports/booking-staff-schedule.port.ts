import type { StaffLinkScope } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

export interface StaffScheduleWindow {
  startAt: string;
  endAt: string;
}

/**
 * Optional published staff schedule (Shifts `ShiftsPublishedSchedule.bookingWindows`). `null`
 * means "not constrained by a schedule" and leaves Booking's People-based behavior unchanged.
 */
export interface BookingStaffSchedulePort {
  bookingWindows(
    scope: StaffLinkScope,
    resourceId: string,
    from: Date,
    to: Date,
    tx?: TransactionContext
  ): Promise<StaffScheduleWindow[] | null>;
}

export const BOOKING_STAFF_SCHEDULE = Symbol("BOOKING_STAFF_SCHEDULE");

/**
 * Reservable windows of a staff-linked resource (People availability, intersected with the
 * published schedule when it constrains Booking). `null` for resources no staff profile links.
 */
export interface StaffWindowsPort {
  absenceVersions?(
    scope: StaffLinkScope,
    visits: readonly { id: string; resourceId: string; startAt: string; endAt: string }[],
    tx?: TransactionContext
  ): Promise<Map<string, string>>;
  windows(
    scope: StaffLinkScope,
    resourceId: string,
    from: Date,
    to: Date,
    tx?: TransactionContext
  ): Promise<StaffScheduleWindow[] | null>;
}

export const BOOKING_STAFF_WINDOWS = Symbol("BOOKING_STAFF_WINDOWS");
