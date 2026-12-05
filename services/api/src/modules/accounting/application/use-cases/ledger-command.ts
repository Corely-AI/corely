import {
  ForbiddenError,
  ValidationError,
  isErr,
  type Result,
  type TransactionContext,
  type UseCaseContext,
  type UseCaseError,
} from "@corely/kernel";
import { stableDigest } from "../../../../shared/utils/stable-digest";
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
  run: (scope: LedgerCommandScope) => Promise<T>,
  missingSettings: () => UseCaseError = () => new ValidationError("Accounting not set up")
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
        throw missingSettings();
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

export function withReplayableAccountingCommand<T>(
  deps: LedgerCommandDeps,
  ctx: UseCaseContext,
  action: "close-period" | "reopen-period" | "draft-journal" | "post-journal",
  input: { idempotencyKey?: string },
  run: (scope: LedgerCommandScope) => Promise<Result<T, UseCaseError>>
): Promise<Result<T, UseCaseError>> {
  if (!input.idempotencyKey) {
    return withAccountingLedger(deps, ctx, run);
  }
  const { tenantId, userId, workspaceId, metadata } = ctx;
  if (!tenantId || !userId) {
    throw new ForbiddenError("An authenticated accounting actor is required.");
  }
  if (ctx.transaction) {
    throw new ValidationError("A keyed accounting command requires its own transaction boundary.");
  }
  const key = JSON.stringify([
    "accounting",
    action,
    tenantId,
    userId,
    workspaceId ?? null,
    metadata?.accountingLegalEntityId ?? null,
    input.idempotencyKey,
  ]);
  return deps.commands.runTransactional(
    key,
    async (transaction) => {
      const result = await withAccountingLedger(deps, { ...ctx, transaction }, run);
      if (isErr(result)) {
        throw result.error;
      }
      return result;
    },
    stableDigest(input)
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
