import type { TransactionContext } from "@corely/kernel";
import type { TimeWindow } from "../../domain/time-windows";
import type { ShiftsScope } from "./shifts-repository.port";

/**
 * Neutral availability owned by People. Unavailable blocks carry the People record id only;
 * no absence kind, reason, notes or raw pattern details cross this port.
 */
export interface ShiftsStaffAvailabilityFact {
  staffId: string;
  patternConfigured: boolean;
  workingWindows: TimeWindow[];
  effectiveWindows: TimeWindow[];
  unavailableBlocks: (TimeWindow & { sourceId: string })[];
}

/** Implemented by People's public `StaffShiftAvailabilityLookup`. */
export interface ShiftsStaffAvailabilityPort {
  /** Ranges: each positive and at most 62 days; at most 600 per call. */
  forStaff(
    scope: ShiftsScope,
    staffId: string,
    ranges: readonly TimeWindow[],
    tx?: TransactionContext
  ): Promise<ShiftsStaffAvailabilityFact>;
}

export const SHIFTS_STAFF_AVAILABILITY = Symbol("SHIFTS_STAFF_AVAILABILITY");
