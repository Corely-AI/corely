import {
  BaseUseCase,
  type UseCaseContext,
  type UseCaseError,
  type Result,
  ok,
  err,
  ConflictError,
  RequireTenant,
} from "@corely/kernel";
import type { CreateLedgerAccountInput, CreateLedgerAccountOutput } from "@corely/contracts";
import { withLedgerConfiguration, type LedgerConfigurationDeps } from "./ledger-configuration";
import { mapAccountToDto } from "../mappers/accounting.mapper";
import { LedgerAccountAggregate } from "../../domain/ledger-account.aggregate";

@RequireTenant()
export class CreateLedgerAccountUseCase extends BaseUseCase<
  CreateLedgerAccountInput,
  CreateLedgerAccountOutput
> {
  constructor(protected readonly deps: LedgerConfigurationDeps) {
    super({ logger: deps.logger });
  }

  protected async handle(
    input: CreateLedgerAccountInput,
    ctx: UseCaseContext
  ): Promise<Result<CreateLedgerAccountOutput, UseCaseError>> {
    // Check for duplicate code
    return withLedgerConfiguration(this.deps, ctx, async (tenantId, _settings, tx) => {
      const existing = await this.deps.accountRepo.findByCode(tenantId, input.code, tx);
      if (existing) {
        return err(new ConflictError("Account code already exists"));
      }

      const now = this.deps.clock.now();
      const account = LedgerAccountAggregate.create({
        id: this.deps.idGenerator.newId(),
        tenantId,
        code: input.code,
        name: input.name,
        type: input.type,
        description: input.description,
        systemAccountKey: input.systemAccountKey,
        isActive: input.isActive,
        now,
      });

      await this.deps.accountRepo.save(account, tx);

      return ok({ account: mapAccountToDto(account) });
    });
  }
}
