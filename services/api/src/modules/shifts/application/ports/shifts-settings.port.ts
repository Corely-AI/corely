import type { MyShiftsPreferences, ShiftsSettings } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type { ShiftsScope } from "./shifts-repository.port";

/**
 * Workspace settings, per-user notification choices and the publication-notification ledger.
 * Writes run inside `ShiftsRepositoryPort.transaction` (the Shifts workspace lock).
 */
export interface ShiftsSettingsRepositoryPort {
  getSettings(scope: ShiftsScope, tx?: TransactionContext): Promise<ShiftsSettings | null>;
  saveSettings(scope: ShiftsScope, settings: ShiftsSettings, tx: TransactionContext): Promise<void>;
  getPreferences(
    scope: ShiftsScope,
    userId: string,
    tx?: TransactionContext
  ): Promise<MyShiftsPreferences | null>;
  savePreferences(
    scope: ShiftsScope,
    userId: string,
    preferences: MyShiftsPreferences,
    tx: TransactionContext
  ): Promise<void>;
  /** Latest publication version whose notifications were delivered for the period. */
  getDeliveredVersion(
    scope: ShiftsScope,
    periodId: string,
    tx: TransactionContext
  ): Promise<number | null>;
  saveDeliveredVersion(
    scope: ShiftsScope,
    periodId: string,
    version: number,
    tx: TransactionContext
  ): Promise<void>;
}

export const SHIFTS_SETTINGS_REPOSITORY = Symbol("SHIFTS_SETTINGS_REPOSITORY");
