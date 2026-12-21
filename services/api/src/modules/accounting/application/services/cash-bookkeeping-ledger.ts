import { BadRequestException, ForbiddenException, Inject, Injectable } from "@nestjs/common";
import type {
  CreateJournalEntryInput,
  DraftCashBookkeepingEntry,
  ListLedgerAccountsOutput,
} from "@corely/contracts";
import { isOk, type TransactionContext } from "@corely/kernel";
import { hasPermission } from "../../../../shared/permissions/effective-permissions";
import { GetWorkspacePermissionsUseCase } from "../../../identity/public";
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
  JOURNAL_ENTRY_REPO_PORT,
  LEDGER_ACCOUNT_REPO_PORT,
  type AccountingSettingsRepoPort,
  type JournalEntryRepoPort,
  type LedgerAccountRepoPort,
} from "../ports/accounting-repository.port";
import { isRequestCashPosting } from "../use-cases/managed-ledger-source";

type Actor = { tenantId: string; workspaceId: string; userId: string };

@Injectable()
export class CashBookkeepingLedger {
  constructor(
    @Inject(AccountingApplication)
    private readonly accounting: Pick<
      AccountingApplication,
      "listLedgerAccounts" | "createJournalEntry" | "postJournalEntry" | "reverseJournalEntry"
    >,
    private readonly permissions: GetWorkspacePermissionsUseCase,
    private readonly entitlements: TenantEntitlementService,
    @Inject(WORKSPACE_REPOSITORY_PORT)
    private readonly workspaces: Pick<WorkspaceRepositoryPort, "getWorkspaceByIdWithLegalEntity">,
    @Inject(ACCOUNTING_SETTINGS_REPO_PORT) private readonly settings: AccountingSettingsRepoPort,
    @Inject(LEDGER_ACCOUNT_REPO_PORT) private readonly accountsRepo: LedgerAccountRepoPort,
    @Inject(JOURNAL_ENTRY_REPO_PORT) private readonly entries: JournalEntryRepoPort
  ) {}

  async authorize(actor: Actor, tx: TransactionContext, post: boolean) {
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
      (post && !hasPermission(grants, accountingPermissions.post)) ||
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
      metadata: { accountingLegalEntityId: entity.id },
    };
  }

  async accounts(actor: Actor, tx: TransactionContext) {
    const context = await this.authorize(actor, tx, false);
    const accounts: ListLedgerAccountsOutput["accounts"] = [];
    let cursor: string | undefined;
    do {
      const result = await this.accounting.listLedgerAccounts.execute(
        { isActive: true, limit: 500, cursor },
        context
      );
      if (!isOk(result)) {
        throw result.error;
      }
      accounts.push(...result.value.accounts);
      cursor = result.value.nextCursor ?? undefined;
    } while (cursor);
    return accounts
      .filter(({ type }) => type === "Income" || type === "Expense")
      .map(({ id, code, name, type }) => ({ id, code, name, type }));
  }

  async counterAccount(actor: Actor, proposal: DraftCashBookkeepingEntry, tx: TransactionContext) {
    const account = await this.accountsRepo.findById(actor.tenantId, proposal.counterAccountId, tx);
    const expectedType = proposal.movementType === "SALE_CASH" ? "Income" : "Expense";
    if (!account?.isActive || account.type !== expectedType) {
      throw new BadRequestException("Choose an active ledger account matching the cash movement");
    }
    return { id: account.id, label: `${account.code} ${account.name}` };
  }

  async post(
    cashEntry: {
      id: string;
      dayKey: string;
      currency: string;
      grossAmountCents: number;
      netAmountCents: number;
      taxAmountCents: number;
      taxCode?: string | null;
    },
    proposal: DraftCashBookkeepingEntry,
    actor: Actor,
    tx: TransactionContext
  ) {
    const context = await this.authorize(actor, tx, true);
    const cash = await this.accountsRepo.findBySystemKey(actor.tenantId, "Cash", tx);
    if (!cash?.isActive || cash.type !== "Asset" || cashEntry.currency !== "EUR") {
      throw new BadRequestException("Set up the active EUR cash ledger account");
    }
    const counter = await this.counterAccount(actor, proposal, tx);
    const cashIn = proposal.movementType === "SALE_CASH";
    const { grossAmountCents, netAmountCents, taxAmountCents, currency } = cashEntry;
    const lines: CreateJournalEntryInput["lines"] = [
      {
        ledgerAccountId: cash.id,
        direction: cashIn ? "Debit" : "Credit",
        amountCents: grossAmountCents,
        currency,
      },
      {
        ledgerAccountId: counter.id,
        direction: cashIn ? "Credit" : "Debit",
        amountCents: netAmountCents,
        currency,
      },
    ];
    if (taxAmountCents > 0) {
      if (!cashIn || cashEntry.taxCode !== "DE_STD_19") {
        throw new BadRequestException(
          "This cash workflow only supports standard German output VAT"
        );
      }
      const vat = await this.accountsRepo.findBySystemKey(actor.tenantId, "OutputVat", tx);
      if (!vat?.isActive || vat.type !== "Liability") {
        throw new BadRequestException("Set up the active output VAT ledger account");
      }
      lines.push({
        ledgerAccountId: vat.id,
        direction: "Credit",
        amountCents: taxAmountCents,
        currency,
      });
    }
    const result = await this.accounting.createJournalEntry.execute(
      {
        postingDate: cashEntry.dayKey,
        memo: proposal.description,
        lines,
        sourceType: "CashEntry",
        sourceId: cashEntry.id,
        sourceRef: proposal.requestId,
      },
      { ...context, metadata: { ...context.metadata, approvedCashEntryId: cashEntry.id } }
    );
    if (!isOk(result)) {
      throw result.error;
    }
    const posted = await this.accounting.postJournalEntry.execute(
      { entryId: result.value.entry.id, expectedDraftRevision: result.value.entry.draftRevision },
      context
    );
    if (!isOk(posted)) {
      throw posted.error;
    }
    return posted.value.entry;
  }

  async findRequestPosting(tenantId: string, cashEntryId: string, tx?: TransactionContext) {
    const posting = await this.entries.findBySource(tenantId, "CashEntry", cashEntryId, tx);
    return posting && isRequestCashPosting(posting) ? posting.id : null;
  }

  async reverse(
    actor: Actor,
    originalCashEntryId: string,
    correction: { id: string; dayKey: string; description: string },
    tx: TransactionContext
  ) {
    const entryId = await this.findRequestPosting(actor.tenantId, originalCashEntryId, tx);
    if (!entryId) {
      return;
    }
    const context = await this.authorize(actor, tx, true);
    const result = await this.accounting.reverseJournalEntry.execute(
      { entryId, reversalDate: correction.dayKey, reversalMemo: correction.description },
      { ...context, metadata: { ...context.metadata, cashBookkeepingReversalId: correction.id } }
    );
    if (!isOk(result)) {
      throw result.error;
    }
  }
}
