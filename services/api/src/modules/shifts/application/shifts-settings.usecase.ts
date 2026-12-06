import { Inject, Injectable } from "@nestjs/common";
import {
  ShiftsPermissions,
  UpdateMyShiftsPreferencesSchema,
  UpdateShiftsSettingsSchema,
  type MyShiftsPreferences,
  type ShiftsSettings,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  CLOCK_PORT_TOKEN,
  type AuditPort,
  type ClockPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { RosterPermissionSets, ShiftsAccessService } from "./shifts-access.service";
import { ShiftsCommandRunner, staleVersion } from "./shifts-command-runner";
import { recordShiftsAudit } from "./roster-support";
import type { ShiftsScope } from "./ports/shifts-repository.port";
import {
  SHIFTS_SETTINGS_REPOSITORY,
  type ShiftsSettingsRepositoryPort,
} from "./ports/shifts-settings.port";

export const DEFAULT_SHIFTS_SETTINGS: ShiftsSettings = {
  version: 1,
  bookingConstraint: "NONE",
  updatedAt: null,
  updatedByUserId: null,
};
export const DEFAULT_SHIFTS_PREFERENCES: MyShiftsPreferences = {
  version: 1,
  publicationNotifications: true,
  updatedAt: null,
};

export async function currentShiftsSettings(
  repo: ShiftsSettingsRepositoryPort,
  scope: ShiftsScope,
  tx?: TransactionContext
): Promise<ShiftsSettings> {
  return (await repo.getSettings(scope, tx)) ?? DEFAULT_SHIFTS_SETTINGS;
}

const selfRead = [ShiftsPermissions.selfRead] as const;

/** Workspace booking policy (publishers) and each user's own notification choice. */
@Injectable()
export class ShiftsSettingsUseCase {
  constructor(
    @Inject(SHIFTS_SETTINGS_REPOSITORY) private readonly settings: ShiftsSettingsRepositoryPort,
    private readonly access: ShiftsAccessService,
    private readonly runner: ShiftsCommandRunner,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async get(ctx: UseCaseContext): Promise<ShiftsSettings> {
    const auth = await this.access.authorize(ctx, RosterPermissionSets.publish);
    return currentShiftsSettings(this.settings, auth.scope);
  }

  update(body: unknown, key: string | undefined, ctx: UseCaseContext): Promise<ShiftsSettings> {
    const input = UpdateShiftsSettingsSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: RosterPermissionSets.publish,
      idempotencyKey: key,
      fingerprint: ["settings.update", input],
      replay: (auth, _reference, tx) => currentShiftsSettings(this.settings, auth.scope, tx),
      run: async (auth, tx) => {
        const current = await currentShiftsSettings(this.settings, auth.scope, tx);
        if (current.version !== input.version) {
          throw staleVersion();
        }
        const next: ShiftsSettings = {
          version: current.version + 1,
          bookingConstraint: input.bookingConstraint,
          updatedAt: this.clock.now().toISOString(),
          updatedByUserId: auth.userId,
        };
        await this.settings.saveSettings(auth.scope, next, tx);
        await recordShiftsAudit(
          this.audit,
          auth,
          {
            action: "shifts.settings.updated",
            entityType: "ShiftsSettings",
            entityId: auth.scope.workspaceId,
            metadata: {
              version: next.version,
              previousBookingConstraint: current.bookingConstraint,
              bookingConstraint: next.bookingConstraint,
            },
          },
          tx
        );
        return { result: next, reference: { kind: "settings", id: auth.scope.workspaceId } };
      },
    });
  }

  async myPreferences(ctx: UseCaseContext): Promise<MyShiftsPreferences> {
    const auth = await this.access.authorize(ctx, selfRead);
    return (
      (await this.settings.getPreferences(auth.scope, auth.userId)) ?? DEFAULT_SHIFTS_PREFERENCES
    );
  }

  updateMyPreferences(
    body: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<MyShiftsPreferences> {
    const input = UpdateMyShiftsPreferencesSchema.parse(body);
    return this.runner.execute({
      ctx,
      permissions: selfRead,
      idempotencyKey: key,
      fingerprint: ["preferences.update", input],
      replay: async (auth, _reference, tx) =>
        (await this.settings.getPreferences(auth.scope, auth.userId, tx)) ??
        DEFAULT_SHIFTS_PREFERENCES,
      run: async (auth, tx) => {
        const current =
          (await this.settings.getPreferences(auth.scope, auth.userId, tx)) ??
          DEFAULT_SHIFTS_PREFERENCES;
        if (current.version !== input.version) {
          throw staleVersion();
        }
        const next: MyShiftsPreferences = {
          version: current.version + 1,
          publicationNotifications: input.publicationNotifications,
          updatedAt: this.clock.now().toISOString(),
        };
        await this.settings.savePreferences(auth.scope, auth.userId, next, tx);
        return { result: next, reference: { kind: "preferences", id: auth.userId } };
      },
    });
  }
}
