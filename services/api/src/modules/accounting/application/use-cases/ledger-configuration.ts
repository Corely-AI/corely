import {
  ForbiddenError,
  ValidationError,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import type { AccountingSettingsAggregate } from "../../domain/accounting-settings.aggregate";
import type { AccountingSetupRepoPort } from "../ports/accounting-setup-repository.port";
import type { BaseDeps } from "./accounting-use-case.deps";

export type LedgerConfigurationDeps = Pick<
  BaseDeps,
  "logger" | "clock" | "idGenerator" | "settingsRepo" | "accountRepo"
> & {
  uow: UnitOfWorkPort;
  setupRepo: AccountingSetupRepoPort;
};

export function withLedgerConfiguration<T>(
  deps: LedgerConfigurationDeps,
  ctx: UseCaseContext,
  task: (
    tenantId: string,
    settings: AccountingSettingsAggregate | null,
    tx: TransactionContext
  ) => Promise<T>
): Promise<T> {
  const tenantId = ctx.tenantId;
  if (!tenantId) {
    throw new ValidationError("Tenant ID is required.");
  }
  const run = async (tx: TransactionContext) => {
    await deps.setupRepo.lockLedger(tenantId, tx);
    const settings = await deps.settingsRepo.findByTenant(tenantId, tx);
    if (
      settings?.reportingProfile &&
      ctx.metadata?.accountingLegalEntityId !== settings.reportingProfile.legalEntityId
    ) {
      throw new ForbiddenError("The verified accounting legal entity is required.");
    }
    return task(tenantId, settings, tx);
  };
  return ctx.transaction ? run(ctx.transaction) : deps.uow.withinTransaction(run);
}
