import type {
  FinanceWorkspaceRules,
  PreviewFinanceWorkspaceRules,
  SaveFinanceWorkspaceRules,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  UNIT_OF_WORK,
  ConflictError,
  ForbiddenError,
  ValidationError,
  type AuditPort,
  type ClockPort,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { Inject, Injectable } from "@nestjs/common";
import { CLOCK_PORT_TOKEN } from "../../../shared/ports/clock.port";
import { SUPPLIER_QUERY_PORT, type SupplierQueryPort } from "../../purchasing/public";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { evaluateFinanceWorkspaceRules } from "../domain/finance-workspace-rules";
import { FinanceWorkspaceRuleStore, type FinanceRuleScope } from "./finance-workspace-rule-store";

@Injectable()
export class ManageFinanceWorkspaceRules {
  constructor(
    private readonly store: FinanceWorkspaceRuleStore,
    private readonly authorizeWorkspace: AuthorizeWorkspaceUseCase,
    @Inject(SUPPLIER_QUERY_PORT) private readonly suppliers: SupplierQueryPort,
    @Inject(UNIT_OF_WORK) private readonly work: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async read(ctx: UseCaseContext) {
    return this.store.read(await this.authorize(ctx));
  }

  async preview(input: PreviewFinanceWorkspaceRules, ctx: UseCaseContext) {
    const scope = await this.authorize(ctx);
    const policy = input.draft ?? (await this.store.read(scope));
    const supplierIds = input.draft?.rules.map(({ condition }) => condition.supplierPartyId) ?? [];
    await this.validateSuppliers(scope, [...supplierIds, input.sample.supplierPartyId]);
    return evaluateFinanceWorkspaceRules(policy, input.sample);
  }

  async save(input: SaveFinanceWorkspaceRules, ctx: UseCaseContext) {
    return this.work.withinTransaction(async (tx) => {
      const actor = await this.authorize(ctx);
      await this.store.lock(actor, tx);
      const current = await this.store.read(actor, tx);
      if (current.version !== input.expectedVersion) {
        throw new ConflictError("Workspace rules changed. Reload the policy before saving.");
      }
      if (input.enabled) {
        const supplierIds = input.rules
          .filter(({ enabled }) => enabled)
          .map(({ condition }) => condition.supplierPartyId);
        await this.validateSuppliers(actor, supplierIds, tx);
      }
      const next: FinanceWorkspaceRules = {
        version: current.version + 1,
        enabled: input.enabled,
        rules: input.rules,
        updatedAt: this.clock.now().toISOString(),
      };
      await this.store.save(actor, next, tx);
      await this.audit.log(
        {
          tenantId: actor.tenantId,
          userId: actor.userId,
          entityType: "FinanceWorkspaceRules",
          entityId: actor.workspaceId,
          action: "finance.workspace-rules.saved",
          metadata: {
            workspaceId: actor.workspaceId,
            version: next.version,
            enabled: next.enabled,
          },
        },
        tx
      );
      return next;
    });
  }

  async authorize(ctx: UseCaseContext) {
    const { tenantId, workspaceId, userId, tenantAdminRoleId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenError("Select an authorized workspace");
    }
    const actor = { tenantId, workspaceId, userId, tenantAdminRoleId };
    if (!(await this.authorizeWorkspace.execute(actor)).canManage) {
      throw new ForbiddenError("Workspace manager access is required for finance rules");
    }
    return actor;
  }

  private async validateSuppliers(
    scope: FinanceRuleScope,
    ids: Array<string | undefined>,
    tx?: TransactionContext
  ) {
    const distinct = new Set(ids.filter((id): id is string => Boolean(id)));
    for (const id of distinct) {
      const supplier = await this.suppliers.getSupplierById(scope.tenantId, id, tx);
      if (!supplier || supplier.archivedAt) {
        throw new ValidationError("Choose a supplier available to this workspace");
      }
    }
  }
}
