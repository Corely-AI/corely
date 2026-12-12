import { Injectable } from "@nestjs/common";
import type { CrmNavigationTarget, CrmSearchKind } from "@corely/contracts";
import { ForbiddenError, type UseCaseContext, type TransactionContext } from "@corely/kernel";
import { hasPermission } from "../../../../shared/permissions/effective-permissions";
import { CrmJobAccessService } from "./crm-job-access.service";
export type CrmSearchAccess = {
  actor: { tenantId: string; workspaceId: string; userId: string };
  deals: boolean;
  parties: boolean;
  notes: boolean;
};
@Injectable()
export class CrmSearchAccessService {
  constructor(private readonly currentAccess: CrmJobAccessService) {}
  async current(ctx: UseCaseContext, tx?: TransactionContext): Promise<CrmSearchAccess> {
    const current = await this.currentAccess.current(ctx, tx);
    if (!hasPermission(current.permissions, "crm.deals.read")) {
      throw new ForbiddenError("CRM record read access is required");
    }
    return {
      actor: current.actor,
      deals: true,
      parties: hasPermission(current.permissions, "party.customers.read"),
      notes: hasPermission(current.permissions, "crm.activities.read"),
    };
  }
  permits(type: CrmSearchKind, access: { parties: boolean; notes: boolean }) {
    return type === "PEOPLE" || type === "COMPANIES"
      ? access.parties
      : type === "NOTES"
        ? access.notes
        : true;
  }
  async target(ctx: UseCaseContext, target: CrmNavigationTarget, tx?: TransactionContext) {
    const access = await this.current(ctx, tx);
    if (!this.permits(target.type, access)) {
      throw new ForbiddenError("Current record access is required");
    }
    return access;
  }
}
