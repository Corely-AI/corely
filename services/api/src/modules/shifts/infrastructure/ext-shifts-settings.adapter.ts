import { Injectable } from "@nestjs/common";
import { PrismaExtKvAdapter } from "@corely/data";
import {
  MyShiftsPreferencesSchema,
  ShiftsSettingsSchema,
  type MyShiftsPreferences,
  type ShiftsSettings,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { z } from "zod";
import type { ShiftsScope } from "../application/ports/shifts-repository.port";
import type { ShiftsSettingsRepositoryPort } from "../application/ports/shifts-settings.port";
import { SHIFTS_MODULE_ID } from "./ext-shifts-repository.adapter";

type SettingsKind = "settings" | "preferences" | "deliveries";
const deliverySchema = z.object({ version: z.number().int().positive() }).strict();

const keyFor = (scope: ShiftsScope, kind: SettingsKind, key: string) => ({
  tenantId: scope.tenantId,
  moduleId: SHIFTS_MODULE_ID,
  scope: `workspace:${scope.workspaceId}:${kind}`,
  key,
});

/** ext.kv persistence for Shifts settings, notification choices and delivery ledger. */
@Injectable()
export class ExtShiftsSettingsAdapter implements ShiftsSettingsRepositoryPort {
  constructor(private readonly kv: PrismaExtKvAdapter) {}

  async getSettings(scope: ShiftsScope, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "settings", "workspace"), tx);
    return row ? ShiftsSettingsSchema.parse(row.value) : null;
  }

  async saveSettings(scope: ShiftsScope, settings: ShiftsSettings, tx: TransactionContext) {
    await this.kv.set(
      { ...keyFor(scope, "settings", "workspace"), value: ShiftsSettingsSchema.parse(settings) },
      tx
    );
  }

  async getPreferences(scope: ShiftsScope, userId: string, tx?: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "preferences", userId), tx);
    return row ? MyShiftsPreferencesSchema.parse(row.value) : null;
  }

  async savePreferences(
    scope: ShiftsScope,
    userId: string,
    preferences: MyShiftsPreferences,
    tx: TransactionContext
  ) {
    await this.kv.set(
      {
        ...keyFor(scope, "preferences", userId),
        value: MyShiftsPreferencesSchema.parse(preferences),
      },
      tx
    );
  }

  async getDeliveredVersion(scope: ShiftsScope, periodId: string, tx: TransactionContext) {
    const row = await this.kv.get(keyFor(scope, "deliveries", periodId), tx);
    return row ? deliverySchema.parse(row.value).version : null;
  }

  async saveDeliveredVersion(
    scope: ShiftsScope,
    periodId: string,
    version: number,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...keyFor(scope, "deliveries", periodId), value: { version } }, tx);
  }
}
