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
import type { AccountingPeriodAggregate } from "../../domain/accounting-period.aggregate";
import type { AccountingSettingsAggregate } from "../../domain/accounting-settings.aggregate";
import { createProfileYearPeriods } from "../../domain/profile-periods";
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
  const period =
    (await deps.periodRepo.findPeriodContainingDate(scope.tenantId, postingDate, scope.tx)) ??
    (await openNextGermanFiscalYear(deps, scope, postingDate));
  if (!period) {
    throw new ValidationError("No period found for posting date");
  }
  if (period.status === "Closed") {
    throw new ValidationError("The posting period is closed.");
  }
}

/**
 * German ledgers keep running after their first fiscal year. When a posting date falls in a later
 * calendar year that has no periods yet, open that year inside the ledger transaction. Years before
 * the confirmed first fiscal year, or beyond next calendar year, stay closed to postings.
 */
async function openNextGermanFiscalYear(
  deps: LedgerCommandDeps,
  scope: LedgerCommandScope,
  postingDate: string
): Promise<AccountingPeriodAggregate | null> {
  const profile = scope.settings.reportingProfile;
  const year = Number(postingDate.slice(0, 4));
  const now = deps.clock.now();
  if (
    profile?.jurisdiction !== "DE" ||
    !Number.isInteger(year) ||
    year <= profile.fiscalYear ||
    year > now.getUTCFullYear() + 1
  ) {
    return null;
  }
  const periods = createProfileYearPeriods({
    tenantId: scope.tenantId,
    jurisdiction: profile.jurisdiction,
    year,
    newId: () => deps.idGenerator.newId(),
    now,
  });
  for (const period of periods) {
    await deps.periodRepo.save(period, scope.tx);
  }
  await deps.audit.log(
    {
      tenantId: scope.tenantId,
      userId: scope.userId,
      action: "accounting.fiscal-year.opened",
      entityType: "AccountingSettings",
      entityId: scope.settings.id,
      metadata: { fiscalYear: year, legalEntityId: profile.legalEntityId },
    },
    scope.tx
  );
  return periods.find((p) => p.startDate <= postingDate && postingDate <= p.endDate) ?? null;
}
