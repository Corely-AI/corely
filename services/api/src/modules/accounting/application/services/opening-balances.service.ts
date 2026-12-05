import { createHash } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  ACCOUNTING_PROFILE_CURRENCY,
  type ApproveOpeningBalancesInput,
  type ApproveOpeningBalancesOutput,
  type PartyRoleType,
  type PreviewOpeningBalancesInput,
  type PreviewOpeningBalancesOutput,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  ConflictError,
  ValidationError,
  type AuditPort,
  type TransactionContext,
} from "@corely/kernel";
import { PARTY_QUERY_PORT, type PartyQueryPort } from "../../../party/public";
import {
  ACCOUNTING_PERIOD_REPO_PORT,
  ACCOUNTING_SETTINGS_REPO_PORT,
  JOURNAL_ENTRY_REPO_PORT,
  LEDGER_ACCOUNT_REPO_PORT,
  type AccountingPeriodRepoPort,
  type AccountingSettingsRepoPort,
  type JournalEntryRepoPort,
  type LedgerAccountRepoPort,
} from "../ports/accounting-repository.port";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { JournalEntryAggregate } from "../../domain/journal-entry.aggregate";
import {
  ACCOUNTING_LEDGER_TRANSACTION,
  type AccountingLedgerTransaction,
} from "../ports/accounting-ledger-transaction.port";
import {
  approvedOpeningBalanceEntryId,
  calculateOpeningBalanceTotals,
} from "../../domain/opening-balances";

export type OpeningBalanceContext = { tenantId: string; userId: string; legalEntityId: string };

const OPENING_BALANCE_MEMO = {
  VN: "Số dư đầu kỳ",
  DE: "Eröffnungsbilanz",
} as const;

const fingerprint = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");

@Injectable()
export class OpeningBalancesService {
  constructor(
    @Inject(ACCOUNTING_SETTINGS_REPO_PORT) private readonly settings: AccountingSettingsRepoPort,
    @Inject(LEDGER_ACCOUNT_REPO_PORT) private readonly accounts: LedgerAccountRepoPort,
    @Inject(JOURNAL_ENTRY_REPO_PORT) private readonly entries: JournalEntryRepoPort,
    @Inject(ACCOUNTING_PERIOD_REPO_PORT) private readonly periods: AccountingPeriodRepoPort,
    @Inject(PARTY_QUERY_PORT)
    private readonly parties: Pick<PartyQueryPort, "hasRoles">,
    @Inject(ACCOUNTING_LEDGER_TRANSACTION) private readonly lock: AccountingLedgerTransaction,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort
  ) {}

  async preview(
    input: PreviewOpeningBalancesInput,
    ctx: OpeningBalanceContext
  ): Promise<PreviewOpeningBalancesOutput> {
    const profile = await this.requireProfile(ctx);
    const totals = await this.validateOpening(input, profile.fiscalYear, ctx);
    return {
      ...totals,
      currency: ACCOUNTING_PROFILE_CURRENCY[profile.jurisdiction],
      reviewFingerprint: fingerprint([ctx.tenantId, profile, input]),
    };
  }

  async approve(
    input: ApproveOpeningBalancesInput,
    ctx: OpeningBalanceContext
  ): Promise<ApproveOpeningBalancesOutput> {
    const opening = input.opening;
    return this.lock.withLedger(ctx.tenantId, async (tx) => {
      const profile = await this.requireProfile(ctx, tx);
      const reviewed = fingerprint([ctx.tenantId, profile, opening]);
      if (reviewed !== input.reviewFingerprint) {
        throw new ValidationError("Preview the opening balances again before approving.");
      }

      const entryId = approvedOpeningBalanceEntryId(
        ctx.tenantId,
        ctx.legalEntityId,
        profile.fiscalYear
      );
      const existing = await this.entries.findById(ctx.tenantId, entryId, tx);
      if (existing) {
        if (existing.status === "Reversed") {
          throw new ConflictError(
            "The original opening balances were reversed. Record the correction in a linked journal entry."
          );
        }
        if (existing.sourceId === reviewed) {
          return { entryId };
        }
        throw new ValidationError("Opening balances for this ledger were already approved.");
      }
      const totals = await this.validateOpening(opening, profile.fiscalYear, ctx, tx);
      const now = this.clock.now();
      const entry = JournalEntryAggregate.createDraft({
        id: entryId,
        tenantId: ctx.tenantId,
        postingDate: opening.postingDate,
        memo: OPENING_BALANCE_MEMO[profile.jurisdiction],
        sourceType: "Migration",
        sourceId: reviewed,
        sourceRef: opening.sourceRef,
        createdBy: ctx.userId,
        now,
        lines: opening.lines.map((line, index) => ({
          id: `${entryId}-${index + 1}`,
          ledgerAccountId: line.accountId,
          amountCents: line.amountMinor,
          currency: ACCOUNTING_PROFILE_CURRENCY[profile.jurisdiction],
          direction: line.direction,
          reference: line.outstandingItem?.documentRef,
          tags: line.outstandingItem && [
            `opening-${line.outstandingItem.kind}:${line.outstandingItem.partyId}`,
            ...(line.outstandingItem.dueDate ? [`due:${line.outstandingItem.dueDate}`] : []),
          ],
        })),
      });
      entry.post({ entryNumber: entryId, postedBy: ctx.userId, now });
      await this.entries.save(entry, tx);
      await this.audit.log(
        {
          tenantId: ctx.tenantId,
          userId: ctx.userId,
          action: "accounting.opening-balances.approved",
          entityType: "JournalEntry",
          entityId: entryId,
          metadata: {
            ...totals,
            legalEntityId: ctx.legalEntityId,
            sourceRef: opening.sourceRef,
            reviewFingerprint: reviewed,
          },
        },
        tx
      );
      return { entryId };
    });
  }

  private async requireProfile(ctx: OpeningBalanceContext, tx?: TransactionContext) {
    const settings = await this.settings.findByTenant(ctx.tenantId, tx);
    const profile = settings?.reportingProfile;
    if (
      !profile ||
      settings?.baseCurrency !== ACCOUNTING_PROFILE_CURRENCY[profile.jurisdiction] ||
      profile.legalEntityId !== ctx.legalEntityId
    ) {
      throw new ValidationError("Set up the statutory ledger for this legal entity first.");
    }
    return profile;
  }

  private async validateOpening(
    input: PreviewOpeningBalancesInput,
    fiscalYear: number,
    ctx: OpeningBalanceContext,
    tx?: TransactionContext
  ) {
    const totals = calculateOpeningBalanceTotals(input.lines);
    const period = await this.periods.findPeriodContainingDate(ctx.tenantId, input.postingDate, tx);
    if (period?.status !== "Open" || !input.postingDate.startsWith(`${fiscalYear}-`)) {
      throw new ValidationError("Choose an open period in the ledger's confirmed fiscal year.");
    }
    const accounts = new Map(
      await Promise.all(
        [...new Set(input.lines.map((line) => line.accountId))].map(
          async (id) => [id, await this.accounts.findById(ctx.tenantId, id, tx)] as const
        )
      )
    );
    const partyRoles = new Map<string, Set<PartyRoleType>>();
    for (const line of input.lines) {
      const account = accounts.get(line.accountId);
      if (!account?.isActive) {
        throw new ValidationError("Every opening balance needs an active account in this ledger.");
      }
      const itemKind =
        account.systemAccountKey === "AR"
          ? "customer"
          : account.systemAccountKey === "AP"
            ? "supplier"
            : undefined;
      if (itemKind !== line.outstandingItem?.kind) {
        throw new ValidationError(
          "Receivable and payable opening lines need their matching outstanding item."
        );
      }
      if (line.outstandingItem) {
        const { partyId, kind } = line.outstandingItem;
        const roles = partyRoles.get(partyId) ?? new Set<PartyRoleType>();
        roles.add(kind === "customer" ? "CUSTOMER" : "SUPPLIER");
        partyRoles.set(partyId, roles);
      }
    }
    const matchingRoles = await Promise.all(
      [...partyRoles].map(([id, roles]) => this.parties.hasRoles(ctx.tenantId, id, [...roles], tx))
    );
    if (matchingRoles.some((valid) => !valid)) {
      throw new ValidationError(
        "Every outstanding item needs a matching customer or supplier in this ledger's tenant."
      );
    }
    return totals;
  }
}
