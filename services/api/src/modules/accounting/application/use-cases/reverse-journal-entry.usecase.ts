import {
  BaseUseCase,
  NotFoundError,
  RequireTenant,
  ValidationError,
  isLocalDate,
  ok,
  type Result,
  type UseCaseContext,
  type UseCaseError,
} from "@corely/kernel";
import type { ReverseJournalEntryInput, ReverseJournalEntryOutput } from "@corely/contracts";
import { JournalEntryAggregate } from "../../domain/journal-entry.aggregate";
import { mapEntryToDto } from "../mappers/accounting.mapper";
import type { LedgerCommandDeps } from "./accounting-use-case.deps";
import { assertOpenPostingPeriod, withAccountingLedger } from "./ledger-command";

@RequireTenant()
export class ReverseJournalEntryUseCase extends BaseUseCase<
  ReverseJournalEntryInput,
  ReverseJournalEntryOutput
> {
  constructor(protected readonly deps: LedgerCommandDeps) {
    super({ logger: deps.logger });
  }

  protected handle(
    input: ReverseJournalEntryInput,
    ctx: UseCaseContext
  ): Promise<Result<ReverseJournalEntryOutput, UseCaseError>> {
    if (!isLocalDate(input.reversalDate)) {
      throw new ValidationError(
        "The reversal date must be a real calendar date in YYYY-MM-DD format."
      );
    }
    return withAccountingLedger(this.deps, ctx, async (scope) => {
      const { tenantId, userId, settings, tx } = scope;
      const originalEntry = await this.deps.entryRepo.findById(tenantId, input.entryId, tx);
      if (!originalEntry) {
        throw new NotFoundError("Journal entry not found");
      }

      const memo = input.reversalMemo || "Reversal of " + originalEntry.memo;
      const toOutput = async (reversalEntry: JournalEntryAggregate) =>
        ok({
          originalEntry: await mapEntryToDto(originalEntry, this.deps.accountRepo, tenantId, tx),
          reversalEntry: await mapEntryToDto(reversalEntry, this.deps.accountRepo, tenantId, tx),
        });

      if (originalEntry.reversedByEntryId) {
        const previous = await this.deps.entryRepo.findById(
          tenantId,
          originalEntry.reversedByEntryId,
          tx
        );
        if (!previous || previous.postingDate !== input.reversalDate || previous.memo !== memo) {
          throw new ValidationError("This journal entry already has a different reversal.");
        }
        return toOutput(previous);
      }
      if (originalEntry.status !== "Posted") {
        throw new ValidationError("Only posted entries can be reversed");
      }
      if (input.reversalDate < originalEntry.postingDate) {
        throw new ValidationError("The reversal date cannot precede the original posting date.");
      }

      await assertOpenPostingPeriod(this.deps, scope, input.reversalDate);
      const now = this.deps.clock.now();
      // Offset the original amounts in their original currency, including historical mismatches.
      const reversalEntry = JournalEntryAggregate.createReversal({
        id: this.deps.idGenerator.newId(),
        tenantId,
        originalEntry,
        reversalDate: input.reversalDate,
        reversalMemo: memo,
        createdBy: userId,
        now,
      });
      const entryNumber = settings.allocateEntryNumber();
      reversalEntry.post({ entryNumber, postedBy: userId, now });
      originalEntry.markAsReversed(reversalEntry.id, now);

      await this.deps.entryRepo.save(reversalEntry, tx);
      await this.deps.entryRepo.save(originalEntry, tx);
      await this.deps.settingsRepo.save(settings, tx);
      await this.deps.audit.log(
        {
          tenantId,
          userId,
          action: "accounting.journal.reversed",
          entityType: "JournalEntry",
          entityId: originalEntry.id,
          metadata: { reversalEntryId: reversalEntry.id, reversalDate: input.reversalDate },
        },
        tx
      );

      return toOutput(reversalEntry);
    });
  }
}
