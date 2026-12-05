import type { UseCaseContext } from "@corely/kernel";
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
