import {
  BaseUseCase,
  ConflictError,
  ForbiddenError,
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
import { journalDraftRevision, mapEntryToDto } from "../mappers/accounting.mapper";
import type { LedgerCommandDeps } from "./accounting-use-case.deps";
import { assertOpenPostingPeriod, withReplayableAccountingCommand } from "./ledger-command";
import { assertManagedLedgerSource } from "./managed-ledger-source";
import { cashBookkeepingWorkspace } from "./cash-bookkeeping-source";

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
    return withReplayableAccountingCommand(this.deps, ctx, "post-journal", input, async (scope) => {
      const { tenantId, userId, settings, tx } = scope;
      const entry = await this.deps.entryRepo.findById(tenantId, input.entryId, tx);
      if (!entry) {
        throw new NotFoundError("Journal entry not found");
      }
      const cashBookkeeping = entry.sourceType === "CashBookkeepingRequest";
      if (cashBookkeeping) {
        if (cashBookkeepingWorkspace(entry.toProps().sourceRef) !== ctx.workspaceId) {
          throw new ForbiddenError("Review this journal in the workspace that submitted it.");
        }
        if (!ctx.metadata?.requireJournalPostApproval || ctx.metadata.cliAgentId) {
          throw new ForbiddenError("Confirm this journal from the human review screen.");
        }
      }
      if (settings.reportingProfile) {
        assertManagedLedgerSource(entry.sourceType, ctx);
      }
      if (
        input.expectedDraftRevision &&
        input.expectedDraftRevision !== journalDraftRevision(entry)
      ) {
        throw new ConflictError(
          "The draft has changed. Review it before confirming posting again."
        );
      }
      if (entry.status !== "Draft") {
        return ok({ entry: await mapEntryToDto(entry, this.deps.accountRepo, tenantId, tx) });
      }

      if (
        (cashBookkeeping ||
          (settings.reportingProfile && ctx.metadata?.requireJournalPostApproval)) &&
        !input.expectedDraftRevision
      ) {
        throw new ConflictError("Open the current draft before confirming its posting.");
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

      await this.deps.entryRepo.save(entry, tx);
      await this.deps.settingsRepo.save(settings, tx);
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
