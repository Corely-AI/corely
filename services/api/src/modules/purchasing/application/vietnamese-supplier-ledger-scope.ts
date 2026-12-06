import { ForbiddenError, type TransactionContext } from "@corely/kernel";
import { ACCOUNTING_APP_ID, type AccountingApplication } from "../../accounting";
import type { TenantEntitlementService } from "../../platform/public";
import type { WorkspaceRepositoryPort } from "../../workspaces/public";

export type VietnameseSupplierLedgerDependencies = {
  workspaces: Pick<WorkspaceRepositoryPort, "getWorkspaceByIdWithLegalEntity">;
  entitlements: Pick<TenantEntitlementService, "isAppEnabled">;
  accounting: Pick<AccountingApplication, "getSetupStatus">;
};

export async function resolveVietnameseSupplierLedger(
  { tenantId, workspaceId }: { tenantId: string; workspaceId?: string | null },
  deps: VietnameseSupplierLedgerDependencies,
  scopeRequired: boolean,
  tx?: TransactionContext
) {
  const { settings } = await deps.accounting.getSetupStatus.getStatus(tenantId, tx);
  const profile = settings?.reportingProfile;
  if (profile?.jurisdiction !== "VN") {
    return null;
  }

  const workspace =
    workspaceId && (await deps.entitlements.isAppEnabled(tenantId, ACCOUNTING_APP_ID, tx))
      ? await deps.workspaces.getWorkspaceByIdWithLegalEntity(tenantId, workspaceId, tx)
      : null;
  const entity = workspace?.legalEntity;
  if (
    !workspaceId ||
    workspace?.tenantId !== tenantId ||
    workspace.deletedAt ||
    workspace.legalEntityId !== profile.legalEntityId ||
    entity?.id !== profile.legalEntityId ||
    entity.tenantId !== tenantId ||
    entity.kind !== "COMPANY" ||
    entity.countryCode !== "VN" ||
    entity.currency !== "VND"
  ) {
    if (scopeRequired) {
      throw new ForbiddenError("The authorized Vietnamese pilot workspace is required.");
    }
    return null;
  }
  return { tenantId, workspaceId, legalEntityId: entity.id };
}
