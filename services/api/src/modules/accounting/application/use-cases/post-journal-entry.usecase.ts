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
  type TransactionContext,
} from "@corely/kernel";
import type { PostJournalEntryInput, PostJournalEntryOutput } from "@corely/contracts";
import type { JournalWriteDeps } from "./accounting-use-case.deps";
import { mapEntryToDto } from "../mappers/accounting.mapper";
import { journalMoneyError } from "../../domain/accounting-amount";

@RequireTenant()
export class PostJournalEntryUseCase extends BaseUseCase<
  PostJournalEntryInput,
  PostJournalEntryOutput
> {
  constructor(protected readonly deps: JournalWriteDeps) {
    super({ logger: deps.logger });
  }

  protected async handle(
    input: PostJournalEntryInput,
    ctx: UseCaseContext
  ): Promise<Result<PostJournalEntryOutput, UseCaseError>> {
    const tenantId = ctx.tenantId!;
    if (!ctx.userId) {
      return err(new ValidationError("userId is required"));
    }

    const entry = await this.deps.entryRepo.findById(tenantId, input.entryId);
    if (!entry) {
      return err(new NotFoundError("Journal entry not found"));
    }

    // Check period locking
    const settings = await this.deps.settingsRepo.findByTenant(tenantId);
    const moneyError = journalMoneyError(entry.lines, settings?.baseCurrency);
    if (moneyError) {
      return err(new ValidationError(moneyError));
    }
    if (settings?.periodLockingEnabled) {
      const period = await this.deps.periodRepo.findPeriodContainingDate(
        tenantId,
        entry.postingDate
      );
      if (!period) {
        return err(new ValidationError("No period found for posting date"));
      }
      if (period.status === "Closed") {
        return err(
          new ValidationError(
            `Posting date ${entry.postingDate} is in closed period ${period.name}`
          )
        );
      }
    }

    // Allocate entry number
    if (!settings) {
      return err(new ValidationError("Accounting not set up"));
    }
    const entryNumber = settings.allocateEntryNumber();

    const now = this.deps.clock.now();

    try {
      entry.post({ entryNumber, postedBy: ctx.userId, now });
    } catch (error) {
      return err(new ValidationError((error as Error).message));
    }

    const persist = async (tx: TransactionContext) => {
      await this.deps.entryRepo.save(entry, tx);
      await this.deps.settingsRepo.save(settings, tx);
    };
    if (ctx.transaction) {
      await persist(ctx.transaction);
    } else {
      await this.deps.uow.withinTransaction(persist);
    }

    return ok({ entry: await mapEntryToDto(entry, this.deps.accountRepo, tenantId) });
  }
}
