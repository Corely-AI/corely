import type { TransactionContext } from "@corely/kernel";
import type { ShiftsScope } from "./shifts-repository.port";

/** Neutral staff facts owned by People. No private personnel fields cross this port. */
export interface ShiftsStaffFact {
  id: string;
  displayName: string;
  archivedAt: string | null;
}

/** Implemented by People's public `StaffOperationsLookup`. */
export interface ShiftsStaffDirectoryPort {
  /** Serializes with People writers (e.g. staff archival) inside the caller's transaction. */
  lock(scope: ShiftsScope, tx: TransactionContext): Promise<void>;
  list(scope: ShiftsScope, tx?: TransactionContext): Promise<ShiftsStaffFact[]>;
  get(scope: ShiftsScope, id: string, tx?: TransactionContext): Promise<ShiftsStaffFact | null>;
}

export const SHIFTS_STAFF_DIRECTORY = Symbol("SHIFTS_STAFF_DIRECTORY");
