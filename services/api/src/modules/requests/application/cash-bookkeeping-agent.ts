import { ConflictException, Injectable, type OnModuleInit } from "@nestjs/common";
import {
  cashBookkeepingOperations,
  DraftCashBookkeepingJournalSchema,
  ReadCashBookkeepingRequestSchema,
} from "@corely/contracts";
import { CashBookkeepingLedger } from "../../accounting";
import { CliAgentOperations } from "../../identity/public";
import { OperationalRequestsUseCase } from "./operational-requests.usecase";

@Injectable()
export class CashBookkeepingAgent implements OnModuleInit {
  constructor(
    private readonly operations: CliAgentOperations,
    private readonly requests: OperationalRequestsUseCase,
    private readonly ledger: CashBookkeepingLedger
  ) {}

  onModuleInit() {
    this.operations.register({
      id: cashBookkeepingOperations.read,
      description:
        "Read a submitted cash-bookkeeping request assigned to the delegator and its active ledger accounts.",
      input: ReadCashBookkeepingRequestSchema,
      authorize: async (actor, tx) => {
        await this.requests.requireCashBookkeepingReviewer(actor, tx);
        await this.ledger.authorize(actor, tx, false);
      },
      execute: ({ requestId }, actor, tx) =>
        this.requests.withCashBookkeepingRequest(requestId, actor, tx, async (request) => ({
          request,
          ledger: await this.ledger.accounts(actor, tx),
        })),
    });
    this.operations.register({
      id: cashBookkeepingOperations.draft,
      description:
        "Save a cash-bookkeeping journal draft for an authorized human to review and post.",
      input: DraftCashBookkeepingJournalSchema,
      authorize: async (actor, tx) => {
        await this.requests.requireCashBookkeepingReviewer(actor, tx);
        await this.ledger.authorize(actor, tx, true);
      },
      execute: (proposal, actor, tx) =>
        this.requests.withCashBookkeepingRequest(proposal.requestId, actor, tx, async (request) => {
          if (request.version !== proposal.requestVersion) {
            throw new ConflictException(
              "The request has changed. Read the current request before drafting."
            );
          }
          const { entry } = await this.ledger.draft(request, proposal, actor, tx);
          return {
            requestId: request.id,
            workspaceId: actor.workspaceId,
            entryId: entry.id,
            status: entry.status,
            reviewPath: `/accounting/journal-entries/${encodeURIComponent(entry.id)}`,
          };
        }),
    });
  }
}
