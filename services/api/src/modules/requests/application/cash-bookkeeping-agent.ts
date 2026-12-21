import { Injectable, type OnModuleInit } from "@nestjs/common";
import {
  cashBookkeepingOperations,
  DraftCashBookkeepingEntrySchema,
  ReadCashBookkeepingRequestSchema,
} from "@corely/contracts";
import { CliAgentOperations } from "../../identity/public";
import { OperationalRequestsUseCase } from "./operational-requests.usecase";
import { RequestCashBookkeeping } from "./request-cash-bookkeeping";

@Injectable()
export class CashBookkeepingAgent implements OnModuleInit {
  constructor(
    private readonly operations: CliAgentOperations,
    private readonly requests: OperationalRequestsUseCase,
    private readonly bookkeeping: RequestCashBookkeeping
  ) {}

  onModuleInit() {
    this.operations.register({
      id: cashBookkeepingOperations.read,
      description:
        "Read an assigned cash-bookkeeping request and the available registers and ledger accounts.",
      input: ReadCashBookkeepingRequestSchema,
      authorize: async (actor, tx) => {
        await this.requests.requireCashBookkeepingReviewer(actor, tx);
        await this.bookkeeping.authorize(actor, false, tx);
      },
      execute: ({ requestId }, actor, tx) =>
        this.requests.withCashBookkeepingRequest(requestId, actor, tx, async (request) => ({
          request,
          ...(await this.bookkeeping.choices(actor, tx)),
        })),
    });
    this.operations.register({
      id: cashBookkeepingOperations.draft,
      description:
        "Prepare a Cash Management entry for an authorized human to approve in Requests.",
      input: DraftCashBookkeepingEntrySchema,
      authorize: async (actor, tx) => {
        await this.requests.requireCashBookkeepingReviewer(actor, tx);
        await this.bookkeeping.authorize(actor, true, tx);
      },
      execute: (proposal, actor, tx) =>
        this.requests.withCashBookkeepingRequest(
          proposal.requestId,
          actor,
          tx,
          async (request, record, saveDraft) => {
            const draftId = await this.bookkeeping.prepare(
              proposal,
              record,
              request.businessDate,
              actor,
              tx
            );
            await saveDraft(draftId);
            return {
              requestId: request.id,
              workspaceId: actor.workspaceId,
              draftId,
              status: "PENDING_REVIEW",
              reviewPath: `/requests/${encodeURIComponent(request.id)}`,
            };
          }
        ),
    });
  }
}
