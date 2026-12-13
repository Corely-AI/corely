import type { TransactionContext } from "@corely/kernel";
import type { ShiftsScope } from "./shifts-repository.port";

/** Neutral People link references (People `StaffRosterLinks`); no personnel fields. */
export interface ShiftsStaffLink {
  staffId: string;
  displayName: string;
  accountId: string | null;
  resourceId: string | null;
  archived: boolean;
}

export interface ShiftsStaffLinksPort {
  links(scope: ShiftsScope, tx?: TransactionContext): Promise<ShiftsStaffLink[]>;
}

/** Resolves the caller's own active staff profile (People `StaffOperationsLookup.forAccount`). */
export interface ShiftsAccountStaffPort {
  forAccount(
    scope: ShiftsScope,
    userId: string,
    tx?: TransactionContext
  ): Promise<{ id: string } | null>;
}

export const SHIFTS_STAFF_LINKS = Symbol("SHIFTS_STAFF_LINKS");
export const SHIFTS_ACCOUNT_STAFF = Symbol("SHIFTS_ACCOUNT_STAFF");
