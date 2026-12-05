import type { TransactionContext, UnitOfWorkPort, UseCaseContext } from "@corely/kernel";
import type { AccountingApplication } from "../../accounting/public";
import type { WorkspaceRepositoryPort } from "../../workspaces/public";

export type StatutoryLedgerContextDeps = {
  accounting: Pick<AccountingApplication, "getSetupStatus">;
  workspaces?: Pick<WorkspaceRepositoryPort, "getWorkspaceByIdWithLegalEntity">;
};

/**
 * Standard purchasing postings on a statutory (non-Vietnamese) ledger must carry the verified
 * legal entity of the authorized workspace. Returns null when the workspace does not own the
 * ledger. Vietnamese pilot ledgers keep their dedicated posting path.
 */
export async function purchasingLedgerContext(
  ctx: UseCaseContext,
  deps: StatutoryLedgerContextDeps
): Promise<UseCaseContext | null> {
  const { tenantId, workspaceId } = ctx;
  if (!tenantId) {
    return ctx;
  }
  const { settings } = await deps.accounting.getSetupStatus.getStatus(tenantId);
  const profile = settings?.reportingProfile;
  if (!profile || profile.jurisdiction === "VN") {
    return ctx;
  }
  const workspace =
    workspaceId && deps.workspaces
      ? await deps.workspaces.getWorkspaceByIdWithLegalEntity(tenantId, workspaceId)
      : null;
  const entity = workspace?.legalEntity;
  if (
    !workspace ||
    workspace.tenantId !== tenantId ||
    workspace.legalEntityId !== profile.legalEntityId ||
    entity?.id !== profile.legalEntityId ||
    entity.tenantId !== tenantId
  ) {
    return null;
  }
  return {
    ...ctx,
    metadata: {
      ...ctx.metadata,
      accountingLegalEntityId: entity.id,
      accountingManagedSource: "Purchasing",
    },
  };
}

/**
 * Runs a purchasing posting so that the journal, the purchasing records and the replay result
 * commit together on a statutory ledger. A failed posting (for example in a closed period) then
 * leaves no managed-source draft behind, and a retry cannot post the same document twice.
 * Ledgers without a statutory profile keep their existing behaviour.
 */
export function withPurchasingLedgerTransaction<T>(
  ctx: UseCaseContext,
  ledgerCtx: UseCaseContext,
  unitOfWork: UnitOfWorkPort | undefined,
  run: (ledger: UseCaseContext, tx?: TransactionContext) => Promise<T>
): Promise<T> {
  if (ledgerCtx === ctx) {
    return run(ctx);
  }
  if (!unitOfWork) {
    throw new Error("Statutory purchasing postings require a transaction boundary.");
  }
  if (ctx.transaction) {
    return run({ ...ledgerCtx, transaction: ctx.transaction }, ctx.transaction);
  }
  return unitOfWork.withinTransaction((tx) => run({ ...ledgerCtx, transaction: tx }, tx));
}
