import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import type { GetWorkspacePermissionsUseCase } from "../../identity/public";
import type { TenantEntitlementService } from "../../platform/public";
import type { VendorBillRepositoryPort } from "./ports/vendor-bill-repository.port";

/**
 * Lets another module show a link to a bill. Checks the reader's own Purchasing access on every
 * call and returns only what identifies the bill: no supplier, line or amount.
 */
export class VendorBillLinkAccess {
  constructor(
    private readonly bills: Pick<VendorBillRepositoryPort, "findById">,
    private readonly permissions: Pick<GetWorkspacePermissionsUseCase, "execute">,
    private readonly entitlements: Pick<TenantEntitlementService, "isAppEnabled">
  ) {}

  async find(vendorBillId: string, ctx: UseCaseContext, tx?: TransactionContext) {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      return null;
    }
    if (!(await this.entitlements.isAppEnabled(tenantId, "purchasing", tx))) {
      return null;
    }
    const { permissions } = await this.permissions.execute(ctx, tx);
    const key = "purchasing.read";
    if (
      permissions.denied.includes(key) ||
      !(permissions.allowAll || permissions.allowed.includes(key))
    ) {
      return null;
    }
    const bill = await this.bills.findById(tenantId, vendorBillId, workspaceId, tx);
    // Older bills may have no workspace; those cannot be attributed, so they are not linkable.
    return bill && bill.workspaceId === workspaceId
      ? {
          vendorBillId: bill.id,
          billNumber: bill.billNumber,
          billDate: bill.billDate?.toString() ?? null,
        }
      : null;
  }
}
