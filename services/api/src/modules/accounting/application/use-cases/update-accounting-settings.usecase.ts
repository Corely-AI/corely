import {
  BaseUseCase,
  type UseCaseContext,
  type UseCaseError,
  type Result,
  ok,
  err,
  ValidationError,
  NotFoundError,
  RequireTenant,
} from "@corely/kernel";
import type {
  UpdateAccountingSettingsInput,
  UpdateAccountingSettingsOutput,
} from "@corely/contracts";
import { withLedgerConfiguration, type LedgerConfigurationDeps } from "./ledger-configuration";
import { mapSettingsToDto } from "../mappers/accounting.mapper";

@RequireTenant()
export class UpdateAccountingSettingsUseCase extends BaseUseCase<
  UpdateAccountingSettingsInput,
  UpdateAccountingSettingsOutput
> {
  constructor(protected readonly deps: LedgerConfigurationDeps) {
    super({ logger: deps.logger });
  }

  protected async handle(
    input: UpdateAccountingSettingsInput,
    ctx: UseCaseContext
  ): Promise<Result<UpdateAccountingSettingsOutput, UseCaseError>> {
    return withLedgerConfiguration(this.deps, ctx, async (_tenantId, settings, tx) => {
      if (!settings) {
        return err(new NotFoundError("Accounting settings not found"));
      }
      if (settings.reportingProfile && input.periodLockingEnabled === false) {
        return err(new ValidationError("Period locking is required for the Vietnamese ledger."));
      }

      const now = this.deps.clock.now();
      settings.updateSettings({
        periodLockingEnabled: input.periodLockingEnabled,
        entryNumberPrefix: input.entryNumberPrefix,
        now,
      });

      await this.deps.settingsRepo.save(settings, tx);

      return ok({ settings: mapSettingsToDto(settings) });
    });
  }
}
