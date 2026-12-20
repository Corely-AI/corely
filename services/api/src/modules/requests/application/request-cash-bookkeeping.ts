import {
  ConflictException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import type { DraftCashBookkeepingEntry } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { CashBookkeepingLedger } from "../../accounting";
import { RequestCashEntry } from "../../cash-management/public";
import { stableDigest } from "../../../shared/utils/stable-digest";
import type { CliAgentActor } from "../../identity/public";
import type { RequestScope } from "./ports/request-repository.port";
import type { OperationalRequestRecord } from "./request-record";

@Injectable()
export class RequestCashBookkeeping {
  constructor(
    private readonly cash: RequestCashEntry,
    private readonly ledger: CashBookkeepingLedger
  ) {}

  async authorize(actor: CliAgentActor, write: boolean, tx: TransactionContext) {
    await this.cash.authorize(actor, write, tx);
    await this.ledger.authorize(actor, tx, false);
  }

  async choices(actor: CliAgentActor, tx: TransactionContext) {
    return {
      registers: await this.cash.listRegisters(actor),
      counterAccounts: await this.ledger.accounts(actor, tx),
    };
  }

  async prepare(
    proposal: DraftCashBookkeepingEntry,
    request: OperationalRequestRecord,
    businessDate: string,
    actor: CliAgentActor,
    tx: TransactionContext
  ) {
    if (proposal.requestVersion !== request.version) {
      throw new ConflictException(
        "The request has changed. Read the current request before drafting."
      );
    }
    const previous = request.cashDraft;
    if (previous?.requestVersion === request.version) {
      const current = await this.cash.getDraft(actor, previous.id, tx);
      if (current) {
        if (stableDigest(current.proposal) !== stableDigest(proposal)) {
          throw new ConflictException("A different cash draft already exists for this request.");
        }
        return previous.id;
      }
    }
    const account = await this.ledger.counterAccount(actor, proposal, tx);
    return this.cash.prepare(proposal, businessDate, account.label, actor, tx);
  }

  async review(scope: RequestScope, record: OperationalRequestRecord, tx?: TransactionContext) {
    const draft = record.cashDraft;
    if (!draft || (draft.requestVersion !== record.version && !draft.cashEntryId)) {
      return null;
    }
    const data = await this.cash.getDraft(scope, draft.id, tx);
    if (!data) {
      return null;
    }
    const { requestId: _id, requestVersion: _version, ...proposal } = data.proposal;
    return {
      ...proposal,
      registerName: data.registerName,
      counterAccountLabel: data.counterAccountLabel,
      draftId: draft.id,
      cashEntryId: draft.cashEntryId,
      journalEntryId: draft.journalEntryId,
    };
  }

  async approve(
    scope: RequestScope,
    record: OperationalRequestRecord,
    draftId: string | undefined,
    allowPossibleDuplicate: boolean,
    ctx: UseCaseContext,
    tx: TransactionContext
  ) {
    if (!ctx.userId || ctx.metadata?.cliAgentId) {
      throw new ForbiddenException("An authorized person must approve the cash draft.");
    }
    const actor = { ...scope, userId: ctx.userId };
    const draft = record.cashDraft;
    if (!draft || draft.id !== draftId || draft.requestVersion !== record.version) {
      throw new ConflictException("Open the current cash draft before approving the request.");
    }
    const prepared = await this.cash.getDraft(scope, draft.id, tx);
    if (
      !prepared ||
      prepared.proposal.requestId !== record.id ||
      prepared.proposal.requestVersion !== record.version
    ) {
      throw new ConflictException("The cash draft has expired or changed. Reload the request.");
    }
    if (record.draft.kind !== "CASH_BOOKKEEPING" || !record.draft.businessDate) {
      throw new ServiceUnavailableException("The cash request has no business date.");
    }
    await this.ledger.authorize(actor, tx, true);
    const account = await this.ledger.counterAccount(actor, prepared.proposal, tx);
    if (account.label !== prepared.counterAccountLabel) {
      throw new ConflictException(
        "The ledger account has changed. Return the request for a new cash draft."
      );
    }
    const entry = await this.cash.confirm(
      actor,
      draft.id,
      prepared.proposal,
      record.draft.businessDate,
      tx,
      allowPossibleDuplicate
    );
    const journal = await this.ledger.post(entry, prepared.proposal, actor, tx);
    return { ...draft, cashEntryId: entry.id, journalEntryId: journal.id };
  }
}
