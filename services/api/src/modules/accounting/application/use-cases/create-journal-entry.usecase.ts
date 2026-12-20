import {
  BaseUseCase,
  type UseCaseContext,
  type UseCaseError,
  type Result,
  type TransactionContext,
  ok,
  isOk,
  ForbiddenError,
  ConflictError,
  err,
  ValidationError,
  RequireTenant,
} from "@corely/kernel";
import type { CreateJournalEntryInput, CreateJournalEntryOutput } from "@corely/contracts";
import type { LedgerCommandDeps } from "./accounting-use-case.deps";
import { mapEntryToDto } from "../mappers/accounting.mapper";
import { journalMoneyError } from "../../domain/accounting-amount";
import { JournalEntryAggregate } from "../../domain/journal-entry.aggregate";
import { withReplayableAccountingCommand } from "./ledger-command";
import { hasStockCostTag } from "../../domain/stock-cost-tag";
import { assertManagedLedgerSource, managedLedgerSource } from "./managed-ledger-source";
import { cashBookkeepingWorkspace } from "./cash-bookkeeping-source";

@RequireTenant()
export class CreateJournalEntryUseCase extends BaseUseCase<
  CreateJournalEntryInput,
  CreateJournalEntryOutput
> {
  constructor(protected readonly deps: LedgerCommandDeps) {
    super({ logger: deps.logger });
  }

  protected async handle(
    input: CreateJournalEntryInput,
    ctx: UseCaseContext
  ): Promise<Result<CreateJournalEntryOutput, UseCaseError>> {
    if (hasStockCostTag(input.lines)) {
      return err(
        new ValidationError("The stock-cost journal tag is reserved for automated entries.")
      );
    }
    return withReplayableAccountingCommand(
      this.deps,
      ctx,
      "draft-journal",
      input,
      async ({ tenantId, userId, settings, tx }) => {
        if (input.sourceType === "CashBookkeepingRequest") {
          if (
            !input.sourceId ||
            ctx.metadata?.cashBookkeepingRequestId !== input.sourceId ||
            cashBookkeepingWorkspace(input.sourceRef) !== ctx.workspaceId
          ) {
            return err(
              new ForbiddenError("Use the cash-bookkeeping request workflow to draft this entry.")
            );
          }
          const existing = await this.deps.entryRepo.findBySource(
            tenantId,
            input.sourceType,
            input.sourceId,
            tx
          );
          if (existing) {
            if (existing.toProps().sourceRef !== input.sourceRef) {
              return err(
                new ConflictError("A different journal draft already exists for this request.")
              );
            }
            return ok({
              entry: await mapEntryToDto(existing, this.deps.accountRepo, tenantId, tx),
            });
          }
        }
        if (settings.reportingProfile) {
          await this.assertNewManagedSource(input, ctx, tenantId, tx);
        }
        const result = await this.writeDraft(input, {
          tenantId,
          userId,
          baseCurrency: settings.baseCurrency,
          tx,
        });
        if (isOk(result)) {
          await this.deps.audit.log(
            {
              tenantId,
              userId,
              action: "accounting.journal.drafted",
              entityType: "JournalEntry",
              entityId: result.value.entry.id,
              metadata: {
                postingDate: input.postingDate,
                ...(input.sourceType === "CashBookkeepingRequest" && {
                  requestId: input.sourceId,
                  workspaceId: ctx.workspaceId,
                  agentId: ctx.metadata?.cliAgentId,
                }),
              },
            },
            tx
          );
        }
        return result;
      }
    );
  }

  async create(
    input: CreateJournalEntryInput,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<Result<CreateJournalEntryOutput, UseCaseError>> {
    if (input.sourceType === "CashBookkeepingRequest") {
      return err(
        new ForbiddenError("Use the cash-bookkeeping request workflow to draft this entry.")
      );
    }
    const tenantId = ctx.tenantId;
    if (!tenantId) {
      return err(new ValidationError("tenantId is required"));
    }
    if (!ctx.userId) {
      return err(new ValidationError("userId is required"));
    }

    const settings = await this.deps.settingsRepo.findByTenant(tenantId, tx);
    if (
      settings?.reportingProfile &&
      ctx.metadata?.accountingLegalEntityId !== settings.reportingProfile.legalEntityId
    ) {
      return err(new ForbiddenError("The verified accounting legal entity is required."));
    }
    if (settings?.reportingProfile) {
      await this.assertNewManagedSource(input, ctx, tenantId, tx);
    }
    return this.writeDraft(input, {
      tenantId,
      userId: ctx.userId,
      baseCurrency: settings?.baseCurrency,
      tx,
    });
  }

  private async assertNewManagedSource(
    { sourceType, sourceId }: CreateJournalEntryInput,
    ctx: UseCaseContext,
    tenantId: string,
    tx?: TransactionContext
  ) {
    if (!sourceType || !managedLedgerSource(sourceType)) {
      return;
    }
    assertManagedLedgerSource(sourceType, ctx);
    if (!sourceId) {
      throw new ValidationError("A managed journal requires a source record.");
    }
    if (await this.deps.entryRepo.findBySource(tenantId, sourceType, sourceId, tx)) {
      throw new ConflictError("This source already has a journal entry.");
    }
  }

  private async writeDraft(
    input: CreateJournalEntryInput,
    {
      tenantId,
      userId,
      baseCurrency,
      tx,
    }: { tenantId: string; userId: string; baseCurrency?: string; tx?: TransactionContext }
  ): Promise<Result<CreateJournalEntryOutput, UseCaseError>> {
    const moneyError = journalMoneyError(input.lines, baseCurrency);
    if (moneyError) {
      return err(new ValidationError(moneyError));
    }

    // Validate accounts exist and are active
    for (const line of input.lines) {
      const account = await this.deps.accountRepo.findById(tenantId, line.ledgerAccountId, tx);
      if (!account) {
        return err(new ValidationError(`Account ${line.ledgerAccountId} not found`));
      }
      if (!account.isActive) {
        return err(new ValidationError(`Account ${account.code} ${account.name} is inactive`));
      }
    }

    const now = this.deps.clock.now();
    const lines = input.lines.map((l, idx) => ({
      id: `${this.deps.idGenerator.newId()}-line-${idx}`,
      ledgerAccountId: l.ledgerAccountId,
      direction: l.direction,
      amountCents: l.amountCents,
      currency: l.currency,
      lineMemo: l.lineMemo,
      reference: l.reference,
      tags: l.tags,
    }));

    const entry = JournalEntryAggregate.createDraft({
      id: this.deps.idGenerator.newId(),
      tenantId,
      postingDate: input.postingDate,
      memo: input.memo,
      lines,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      sourceRef: input.sourceRef,
      createdBy: userId,
      now,
    });

    await this.deps.entryRepo.save(entry, tx);

    return ok({ entry: await mapEntryToDto(entry, this.deps.accountRepo, tenantId, tx) });
  }
}
