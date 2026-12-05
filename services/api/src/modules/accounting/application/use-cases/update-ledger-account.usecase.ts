import {
  BaseUseCase,
  type UseCaseContext,
  type UseCaseError,
  type Result,
  ok,
  err,
  NotFoundError,
  RequireTenant,
} from "@corely/kernel";
import type { UpdateLedgerAccountInput, UpdateLedgerAccountOutput } from "@corely/contracts";
import { withLedgerConfiguration, type LedgerConfigurationDeps } from "./ledger-configuration";
import { mapAccountToDto } from "../mappers/accounting.mapper";

@RequireTenant()
export class UpdateLedgerAccountUseCase extends BaseUseCase<
  UpdateLedgerAccountInput,
  UpdateLedgerAccountOutput
> {
  constructor(protected readonly deps: LedgerConfigurationDeps) {
    super({ logger: deps.logger });
  }

  protected async handle(
    input: UpdateLedgerAccountInput,
    ctx: UseCaseContext
  ): Promise<Result<UpdateLedgerAccountOutput, UseCaseError>> {
    return withLedgerConfiguration(this.deps, ctx, async (tenantId, _settings, tx) => {
      const account = await this.deps.accountRepo.findById(tenantId, input.accountId, tx);
      if (!account) {
        return err(new NotFoundError("Account not found"));
      }

      const now = this.deps.clock.now();

      if (input.name || input.description !== undefined) {
        account.update({ name: input.name, description: input.description, now });
      }

      if (input.isActive !== undefined) {
        if (input.isActive) {
          account.activate(now);
        } else {
          account.deactivate(now);
        }
      }

      await this.deps.accountRepo.save(account, tx);

      return ok({ account: mapAccountToDto(account) });
    });
  }
}
