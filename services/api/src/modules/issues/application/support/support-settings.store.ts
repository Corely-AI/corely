import { Inject, Injectable } from "@nestjs/common";
import {
  SUPPORT_RESPONSE_TARGET_DEFAULT_HOURS,
  SupportSettingsSchema,
  type SupportSettings,
} from "@corely/contracts";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import type { SupportScope } from "../ports/support-ticket-repository.port";

const keyFor = (scope: SupportScope) => ({
  tenantId: scope.tenantId,
  moduleId: "issues",
  scope: `workspace:${scope.workspaceId}:helpdesk`,
  key: "settings",
});

/** Workspace Helpdesk settings in extension storage; no dedicated table. */
@Injectable()
export class SupportSettingsStore {
  constructor(@Inject(EXT_KV_PORT) private readonly kv: ExtKvPort) {}

  async get(scope: SupportScope, tx?: TransactionContext): Promise<SupportSettings> {
    const stored = SupportSettingsSchema.safeParse((await this.kv.get(keyFor(scope), tx))?.value);
    return stored.success
      ? stored.data
      : { responseTargetHours: SUPPORT_RESPONSE_TARGET_DEFAULT_HOURS };
  }

  async set(scope: SupportScope, settings: SupportSettings, tx: TransactionContext) {
    await this.kv.set({ ...keyFor(scope), value: settings }, tx);
  }
}
