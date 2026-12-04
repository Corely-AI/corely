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
import { withAccountingLedger } from "./ledger-command";
import { hasStockCostTag } from "../../domain/stock-cost-tag";
import { assertManagedLedgerSource, managedLedgerSource } from "./managed-ledger-source";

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
    return withAccountingLedger(this.deps, ctx, async ({ tenantId, userId, tx }) => {
      const result = await this.create(input, ctx, tx);
      if (isOk(result)) {
        await this.deps.audit.log(
          {
            tenantId,
            userId,
            action: "accounting.journal.drafted",
            entityType: "JournalEntry",
            entityId: result.value.entry.id,
            metadata: { postingDate: input.postingDate },
          },
          tx
        );
      }
      return result;
    });
  }

  async create(
    input: CreateJournalEntryInput,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<Result<CreateJournalEntryOutput, UseCaseError>> {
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
    if (settings?.reportingProfile && managedLedgerSource(input.sourceType) && input.sourceType) {
      assertManagedLedgerSource(input.sourceType, ctx);
      if (!input.sourceId) {
        return err(new ValidationError("A managed journal requires a source record."));
      }
      if (await this.deps.entryRepo.findBySource(tenantId, input.sourceType, input.sourceId, tx)) {
        return err(new ConflictError("This source already has a journal entry."));
      }
    }
    const moneyError = journalMoneyError(input.lines, settings?.baseCurrency);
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
      createdBy: ctx.userId,
      now,
    });

    await this.deps.entryRepo.save(entry, tx);

    return ok({ entry: await mapEntryToDto(entry, this.deps.accountRepo, tenantId, tx) });
  }
}
