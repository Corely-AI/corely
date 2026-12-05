import {
  BaseUseCase,
  NotFoundError,
  type UseCaseContext,
  type UseCaseError,
  type Result,
  ok,
  err,
  ValidationError,
  RequireTenant,
} from "@corely/kernel";
import type {
  UpdateAccountingSettingsInput,
  UpdateAccountingSettingsOutput,
} from "@corely/contracts";
import type { LedgerCommandDeps } from "./accounting-use-case.deps";
import { withAccountingLedger } from "./ledger-command";
import { mapSettingsToDto } from "../mappers/accounting.mapper";

@RequireTenant()
export class UpdateAccountingSettingsUseCase extends BaseUseCase<
  UpdateAccountingSettingsInput,
  UpdateAccountingSettingsOutput
> {
  constructor(protected readonly deps: LedgerCommandDeps) {
    super({ logger: deps.logger });
  }

  protected async handle(
    input: UpdateAccountingSettingsInput,
    ctx: UseCaseContext
  ): Promise<Result<UpdateAccountingSettingsOutput, UseCaseError>> {
    return withAccountingLedger(
      this.deps,
      ctx,
      async ({ settings, tx }) => {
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
      },
      () => new NotFoundError("Accounting settings not found")
    );
  }
}
