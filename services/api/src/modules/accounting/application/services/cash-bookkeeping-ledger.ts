import { ForbiddenException, Inject, Injectable } from "@nestjs/common";
import type { DraftCashBookkeepingJournal } from "@corely/contracts";
import { isOk, type TransactionContext } from "@corely/kernel";
import { hasPermission } from "../../../../shared/permissions/effective-permissions";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import { GetWorkspacePermissionsUseCase } from "../../../identity/public";
import type { CliAgentActor } from "../../../identity/public";
import { TenantEntitlementService } from "../../../platform/public";
import {
  WORKSPACE_REPOSITORY_PORT,
  type WorkspaceRepositoryPort,
} from "../../../workspaces/public";
import { ACCOUNTING_APP_ID } from "../../accounting.manifest";
import { accountingPermissions } from "../../accounting.permissions";
import { AccountingApplication } from "../accounting.application";
import {
  ACCOUNTING_SETTINGS_REPO_PORT,
  type AccountingSettingsRepoPort,
} from "../ports/accounting-repository.port";
import { cashBookkeepingSourceRef } from "../use-cases/cash-bookkeeping-source";

@Injectable()
export class CashBookkeepingLedger {
  constructor(
    @Inject(AccountingApplication)
    private readonly accounting: Pick<
      AccountingApplication,
      "listLedgerAccounts" | "createJournalEntry"
    >,
    private readonly permissions: GetWorkspacePermissionsUseCase,
    private readonly entitlements: TenantEntitlementService,
    @Inject(WORKSPACE_REPOSITORY_PORT)
    private readonly workspaces: Pick<WorkspaceRepositoryPort, "getWorkspaceByIdWithLegalEntity">,
    @Inject(ACCOUNTING_SETTINGS_REPO_PORT) private readonly settings: AccountingSettingsRepoPort
  ) {}

  async authorize(actor: CliAgentActor, tx: TransactionContext, write: boolean) {
    const { tenantId, workspaceId, userId } = actor;
    const { permissions } = await this.permissions.execute({ tenantId, workspaceId, userId }, tx);
    const grants = {
      allowAll: permissions.allowAll,
      allowed: new Set(permissions.allowed),
      denied: new Set(permissions.denied),
    };
    const entitlement = await this.entitlements.getTenantEntitlement(tenantId, tx);
    if (
      !hasPermission(grants, accountingPermissions.read) ||
      (write && !hasPermission(grants, accountingPermissions.manage)) ||
      !entitlement.isAppEnabled(ACCOUNTING_APP_ID)
    ) {
      throw new ForbiddenException("Accounting access denied");
    }

    const workspace = await this.workspaces.getWorkspaceByIdWithLegalEntity(
      tenantId,
      workspaceId,
      tx
    );
    const entity = workspace?.legalEntity;
    const settings = await this.settings.findByTenant(tenantId, tx);
    if (
      !workspace ||
      workspace.deletedAt ||
      workspace.tenantId !== tenantId ||
      !entity ||
      entity.tenantId !== tenantId ||
      workspace.legalEntityId !== entity.id ||
      entity.kind !== "COMPANY" ||
      entity.countryCode !== "DE" ||
      entity.currency !== "EUR" ||
      settings?.baseCurrency !== "EUR" ||
      settings.reportingProfile?.jurisdiction !== "DE" ||
      settings.reportingProfile.legalEntityId !== entity.id
    ) {
      throw new ForbiddenException("Set up the German EUR ledger for this workspace's company");
    }
    return {
      tenantId,
      workspaceId,
      userId,
      transaction: tx,
      metadata: { accountingLegalEntityId: entity.id, cliAgentId: actor.agentId },
    };
  }

  async accounts(actor: CliAgentActor, tx: TransactionContext) {
    const context = await this.authorize(actor, tx, false);
    const result = await this.accounting.listLedgerAccounts.execute(
      { isActive: true, limit: 500 },
      context
    );
    if (!isOk(result)) {
      throw result.error;
    }
    return result.value;
  }

  async draft(
    request: { id: string; version: number; businessDate: string },
    proposal: DraftCashBookkeepingJournal,
    actor: CliAgentActor,
    tx: TransactionContext
  ) {
    const context = await this.authorize(actor, tx, true);
    const sourceRef = cashBookkeepingSourceRef(
      actor.workspaceId,
      request.version,
      stableDigest({ memo: proposal.memo, lines: proposal.lines })
    );
    const result = await this.accounting.createJournalEntry.execute(
      {
        postingDate: request.businessDate,
        memo: proposal.memo,
        lines: proposal.lines,
        sourceType: "CashBookkeepingRequest",
        sourceId: request.id,
        sourceRef,
      },
      {
        ...context,
        metadata: { ...context.metadata, cashBookkeepingRequestId: request.id },
      }
    );
    if (!isOk(result)) {
      throw result.error;
    }
    return result.value;
  }
}
