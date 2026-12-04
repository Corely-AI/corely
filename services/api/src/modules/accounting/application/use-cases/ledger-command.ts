import {
  ForbiddenError,
  ValidationError,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import type { AccountingSettingsAggregate } from "../../domain/accounting-settings.aggregate";
import type { LedgerCommandDeps } from "./accounting-use-case.deps";

type LedgerCommandScope = {
  tenantId: string;
  userId: string;
  settings: AccountingSettingsAggregate;
  tx: TransactionContext;
};

export function withAccountingLedger<T>(
  deps: LedgerCommandDeps,
  ctx: UseCaseContext,
  run: (scope: LedgerCommandScope) => Promise<T>
): Promise<T> {
  const { tenantId, userId } = ctx;
  if (!tenantId || !userId) {
    throw new ForbiddenError("An authenticated accounting actor is required.");
  }

  return deps.ledgerTransaction.withLedger(
    tenantId,
    async (tx) => {
      const settings = await deps.settingsRepo.findByTenant(tenantId, tx);
      if (!settings) {
        throw new ValidationError("Accounting not set up");
      }
      if (
        settings.reportingProfile &&
        ctx.metadata?.accountingLegalEntityId !== settings.reportingProfile.legalEntityId
      ) {
        throw new ForbiddenError("The verified accounting legal entity is required.");
      }
      return run({ tenantId, userId, settings, tx });
    },
    ctx.transaction
  );
}

export async function assertOpenPostingPeriod(
  deps: LedgerCommandDeps,
  scope: LedgerCommandScope,
  postingDate: string
): Promise<void> {
  if (!scope.settings.reportingProfile && !scope.settings.periodLockingEnabled) {
    return;
  }
  const period = await deps.periodRepo.findPeriodContainingDate(
    scope.tenantId,
    postingDate,
    scope.tx
  );
  if (!period) {
    throw new ValidationError("No period found for posting date");
  }
  if (period.status === "Closed") {
    throw new ValidationError("The posting period is closed.");
  }
}
