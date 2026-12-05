import {
  BaseUseCase,
  type UseCaseContext,
  type UseCaseError,
  type Result,
  ok,
  err,
  ValidationError,
  NotFoundError,
  RequireTenant,
} from "@corely/kernel";
import type { UpdateJournalEntryInput, UpdateJournalEntryOutput } from "@corely/contracts";
import type { LedgerCommandDeps } from "./accounting-use-case.deps";
import { mapEntryToDto } from "../mappers/accounting.mapper";
import { journalMoneyError } from "../../domain/accounting-amount";
import { withAccountingLedger } from "./ledger-command";
import { hasStockCostTag } from "../../domain/stock-cost-tag";
import { assertManagedLedgerSource } from "./managed-ledger-source";

@RequireTenant()
export class UpdateJournalEntryUseCase extends BaseUseCase<
  UpdateJournalEntryInput,
  UpdateJournalEntryOutput
> {
  constructor(protected readonly deps: LedgerCommandDeps) {
    super({ logger: deps.logger });
  }

  protected async handle(
    input: UpdateJournalEntryInput,
    ctx: UseCaseContext
  ): Promise<Result<UpdateJournalEntryOutput, UseCaseError>> {
    return withAccountingLedger(this.deps, ctx, async ({ tenantId, userId, settings, tx }) => {
      const entry = await this.deps.entryRepo.findById(tenantId, input.entryId, tx);
      if (!entry) {
        return err(new NotFoundError("Journal entry not found"));
      }
      if (settings.reportingProfile) {
        assertManagedLedgerSource(entry.sourceType, ctx);
      }

      if (entry.status !== "Draft") {
        return err(new ValidationError("Only draft entries can be updated"));
      }
      if (input.lines && (hasStockCostTag(input.lines) || hasStockCostTag(entry.toProps().lines))) {
        return err(
          new ValidationError("Stock-cost journal lines are managed by Accounting automation.")
        );
      }

      if (input.lines) {
        const moneyError = journalMoneyError(input.lines, settings.baseCurrency);
        if (moneyError) {
          return err(new ValidationError(moneyError));
        }
        for (const line of input.lines) {
          const account = await this.deps.accountRepo.findById(tenantId, line.ledgerAccountId, tx);
          if (!account?.isActive) {
            return err(
              new ValidationError("Journal lines require active accounts in this ledger.")
            );
          }
        }
      }

      const now = this.deps.clock.now();
      const lines = input.lines
        ? input.lines.map((l, idx) => ({
            id: `${input.entryId}-line-${idx}`,
            ledgerAccountId: l.ledgerAccountId,
            direction: l.direction,
            amountCents: l.amountCents,
            currency: l.currency,
            lineMemo: l.lineMemo,
            reference: l.reference,
            tags: l.tags,
          }))
        : undefined;

      entry.updateDraft({
        postingDate: input.postingDate,
        memo: input.memo,
        lines,
        now,
      });

      await this.deps.entryRepo.save(entry, tx, { preserveDraftAmounts: true });
      await this.deps.audit.log(
        {
          tenantId,
          userId,
          action: "accounting.journal.draft-updated",
          entityType: "JournalEntry",
          entityId: entry.id,
          metadata: { postingDate: entry.postingDate },
        },
        tx
      );

      return ok({ entry: await mapEntryToDto(entry, this.deps.accountRepo, tenantId, tx) });
    });
  }
}
