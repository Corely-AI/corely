import {
  BaseUseCase,
  NotFoundError,
  RequireTenant,
  ValidationError,
  ok,
  type Result,
  type UseCaseContext,
  type UseCaseError,
} from "@corely/kernel";
import type { PostJournalEntryInput, PostJournalEntryOutput } from "@corely/contracts";
import { journalMoneyError } from "../../domain/accounting-amount";
import { mapEntryToDto } from "../mappers/accounting.mapper";
import type { LedgerCommandDeps } from "./accounting-use-case.deps";
import { assertOpenPostingPeriod, withAccountingLedger } from "./ledger-command";
import { assertManagedLedgerSource } from "./managed-ledger-source";

@RequireTenant()
export class PostJournalEntryUseCase extends BaseUseCase<
  PostJournalEntryInput,
  PostJournalEntryOutput
> {
  constructor(protected readonly deps: LedgerCommandDeps) {
    super({ logger: deps.logger });
  }

  protected handle(
    input: PostJournalEntryInput,
    ctx: UseCaseContext
  ): Promise<Result<PostJournalEntryOutput, UseCaseError>> {
    return withAccountingLedger(this.deps, ctx, async (scope) => {
      const { tenantId, userId, settings, tx } = scope;
      const entry = await this.deps.entryRepo.findById(tenantId, input.entryId, tx);
      if (!entry) {
        throw new NotFoundError("Journal entry not found");
      }
      if (settings.reportingProfile) {
        assertManagedLedgerSource(entry.sourceType, ctx);
      }
      if (entry.status !== "Draft") {
        return ok({ entry: await mapEntryToDto(entry, this.deps.accountRepo, tenantId, tx) });
      }

      const moneyError = journalMoneyError(entry.lines, settings.baseCurrency);
      if (moneyError) {
        throw new ValidationError(moneyError);
      }
      await assertOpenPostingPeriod(this.deps, scope, entry.postingDate);

      const entryNumber = settings.allocateEntryNumber();
      const now = this.deps.clock.now();
      try {
        entry.post({ entryNumber, postedBy: userId, now });
      } catch (error) {
        if (error instanceof Error) {
          throw new ValidationError(error.message);
        }
        throw error;
      }

      await this.deps.settingsRepo.save(settings, tx);
      await this.deps.entryRepo.save(entry, tx);
      await this.deps.audit.log(
        {
          tenantId,
          userId,
          action: "accounting.journal.posted",
          entityType: "JournalEntry",
          entityId: entry.id,
          metadata: { entryNumber, postingDate: entry.postingDate },
        },
        tx
      );
      return ok({ entry: await mapEntryToDto(entry, this.deps.accountRepo, tenantId, tx) });
    });
  }
}
