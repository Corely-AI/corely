import type { StaffCommitment } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type { ShiftsScope } from "./shifts-repository.port";

/** A Booking fact for one resource (the shared `StaffCommitment` wire type): no customer data. */
export type ShiftsBookingCommitment = StaffCommitment;

/** Implemented by Booking's public `StaffBookingAdapter` (read-only use). */
export interface ShiftsBookingCommitmentsPort {
  /** Confirmed/held bookings and active holds of the resource that end after `from`. */
  commitments(
    scope: ShiftsScope,
    resourceId: string,
    from: Date,
    tx?: TransactionContext
  ): Promise<ShiftsBookingCommitment[]>;
}

export const SHIFTS_BOOKING_COMMITMENTS = Symbol("SHIFTS_BOOKING_COMMITMENTS");
