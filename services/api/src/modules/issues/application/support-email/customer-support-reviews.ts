import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import {
  CUSTOMER_SUPPORT_REVIEW_CHANGED,
  CustomerSupportReviewCommandSchema,
  CustomerSupportReviewPointerSchema,
  CustomerSupportReviewRevisionSchema,
  ProposeCustomerSupportReplySchema,
  type CustomerSupportReviewPointer,
  type CustomerSupportReviewRevision,
  type CustomerSupportReviewView,
} from "@corely/contracts";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type OutboxPort,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { z } from "zod";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { isSupportTicketOpen } from "../../domain/support-ticket.rules";
import type { SupportTicket } from "../../domain/support-ticket.rules";
import {
  SUPPORT_TICKET_REPOSITORY,
  type SupportScope,
  type SupportTicketRepositoryPort,
} from "../ports/support-ticket-repository.port";
import { CustomerSupportAccessService } from "../support/customer-support-access.service";
import { staleTicket, supportId } from "../support/support-projection";
import { SupportEmailReplies } from "./support-email-replies";
import { CustomerChannelConversations } from "../support/customer-channel-conversations";

type ProposalActor = SupportScope & { userId: string; agentId: string; runId?: string };
const receiptSchema = z.object({
  fingerprint: z.string(),
  revision: z.number(),
  replyId: z.string().optional(),
});
const anchorSchema = z
  .object({
    appliedMessages: z.number().int().nonnegative(),
    acceptedReplies: z.number().int().nonnegative(),
  })
  .strict();
type ReviewAnchor = z.infer<typeof anchorSchema>;
type StoredRevision = CustomerSupportReviewRevision & { anchor?: ReviewAnchor };
const generationSchema = z.object({
  revision: z.number().int().positive(),
  generation: z.number().int().positive(),
});
const confidentialPattern =
  /\x60{3}|-----BEGIN [^-]+PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._~+/-]{12,}|\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[A-Z0-9]{16})\b/i;

function currentScope(scope: SupportScope) {
  return {
    tenantId: scope.tenantId,
    moduleId: "issues",
    scope: `workspace:${scope.workspaceId}:helpdesk:review-current`,
  };
}

function currentKey(scope: SupportScope, id: string) {
  return { ...currentScope(scope), key: id };
}

function revisionKey(scope: SupportScope, id: string, key: string) {
  return {
    tenantId: scope.tenantId,
    moduleId: "issues",
    scope: `workspace:${scope.workspaceId}:helpdesk:review:${id}`,
    key,
  };
}

@Injectable()
export class CustomerSupportReviews {
  constructor(
    private readonly access: CustomerSupportAccessService,
    private readonly replies: SupportEmailReplies,
    @Inject(SUPPORT_TICKET_REPOSITORY) private readonly tickets: SupportTicketRepositoryPort,
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Optional() private readonly channels?: CustomerChannelConversations
  ) {}

  async stateFor(scope: SupportScope, ids: string[], tx?: TransactionContext) {
    if (!ids.length) {
      return new Map<string, CustomerSupportReviewPointer>();
    }
    const entries = await this.kv.list({ ...currentScope(scope), keys: ids }, tx);
    return new Map(
      entries.map(({ key, value }) => [key, CustomerSupportReviewPointerSchema.parse(value)])
    );
  }

  async workState(scope: SupportScope, id: string, tx?: TransactionContext) {
    const review = await this.current(scope, id, tx);
    if (!review) {
      return null;
    }
    return {
      ...this.pointer(review),
      instructions: review.state === "RETURNED" ? review.instructions : null,
    };
  }

  async approvedKnowledgeSource(scope: SupportScope, id: string, tx?: TransactionContext) {
    const review = await this.current(scope, id, tx);
    if (review?.state !== "APPROVED" || !review.replyId || !review.anchor) {
      return null;
    }
    const { appliedMessages, acceptedReplies } = await this.replies.reviewAnchor(
      { ...scope, ticketId: id },
      tx
    );
    return appliedMessages === review.anchor.appliedMessages &&
      acceptedReplies === review.anchor.acceptedReplies + 1
      ? { ticketId: id, reviewRevision: review.revision, replyId: review.replyId }
      : null;
  }

  async isCurrent(scope: SupportScope, id: string, ticketVersion: number, tx?: TransactionContext) {
    const review = await this.current(scope, id, tx);
    return !!review && (await this.isCurrentRevision(scope, id, review, ticketVersion, tx));
  }

  async pendingNotice(
    scope: SupportScope,
    id: string,
    ticketVersion: number,
    tx?: TransactionContext
  ) {
    const review = await this.current(scope, id, tx);
    if (
      !review ||
      (review.state !== "AWAITING_REVIEW" && review.state !== "NEEDS_INVESTIGATION") ||
      !(await this.isCurrentRevision(scope, id, review, ticketVersion, tx))
    ) {
      return null;
    }
    return {
      ...this.pointer(review),
      proposalRevision: await this.proposalRevision(scope, id, review, tx),
    };
  }

  async view(id: string, ctx: UseCaseContext): Promise<CustomerSupportReviewView> {
    const { scope, userId } = await this.access.requireOperator(ctx);
    const ticket = await this.ticket(scope, id);
    const canReview = await this.access.canReview(scope, userId);
    const settings = await this.access.readSettings(scope);
    const stored = canReview ? await this.current(scope, id) : null;
    const { anchor, ...review } = stored ?? {};
    const currentAnchor = anchor ? await this.reviewAnchor(scope, id) : undefined;
    const freshness = stored ? this.freshness(stored, ticket.version, currentAnchor) : "CURRENT";
    return {
      canReview,
      submissionsEnabled: settings.replyProposalsEnabled ?? false,
      ticketVersion: ticket.version,
      stale: freshness !== "CURRENT",
      ...(freshness === "ANSWERED" ? { retired: true } : {}),
      review: stored ? CustomerSupportReviewRevisionSchema.parse(review) : null,
    };
  }

  /** Called by the authenticated, scoped CLI operation within its grant transaction. */
  async propose(
    raw: unknown,
    actor: ProposalActor,
    tx: TransactionContext,
    authorizeNew?: (ticket: SupportTicket) => Promise<void>
  ) {
    const parsed = ProposeCustomerSupportReplySchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException("Check the proposal and its private evidence");
    }
    const input = parsed.data;
    const { scope } = await this.access.requireOperator(actor, tx);
    if (!(await this.access.readSettings(scope, tx)).replyProposalsEnabled) {
      throw new ForbiddenException("Reply proposals are disabled in this workspace");
    }
    const evidenceText = [
      input.evidence.summary,
      ...input.evidence.missingFacts,
      ...input.evidence.sources.map(({ path }) => path),
      input.outcome === "DRAFT" ? input.body : input.reason,
    ];
    if (evidenceText.some((value) => confidentialPattern.test(value))) {
      throw new BadRequestException("Remove credentials and code excerpts from the proposal");
    }
    const id = input.ticketId;
    const ticket = await this.ticket(scope, id, tx);
    const fingerprint = supportId([input]);
    const key = revisionKey(
      scope,
      id,
      `submission:${supportId([actor.agentId, input.idempotencyKey])}`
    );
    const receipt = await this.kv.get(key, tx);
    if (receipt) {
      const previous = receiptSchema.parse(receipt.value);
      if (previous.fingerprint !== fingerprint) {
        throw new ConflictException("This submission key already belongs to another proposal");
      }
      return this.pointer(await this.revision(scope, id, previous.revision, tx));
    }
    if (!isSupportTicketOpen(ticket.status) || ticket.version !== input.ticketVersion) {
      throw staleTicket();
    }
    await authorizeNew?.(ticket);
    const previous = await this.current(scope, id, tx);
    const anchor = await this.reviewAnchor(scope, id, tx);
    const freshness = previous ? this.freshness(previous, ticket.version, anchor) : "CURRENT";
    if (
      previous &&
      (freshness === "ANSWERED" || (freshness === "CURRENT" && previous.state !== "RETURNED"))
    ) {
      throw new ConflictException(
        "The current conversation already has a review decision or draft"
      );
    }
    const next: StoredRevision = {
      anchor,
      revision: (previous?.revision ?? 0) + 1,
      ticketVersion: ticket.version,
      state: input.outcome === "DRAFT" ? "AWAITING_REVIEW" : "NEEDS_INVESTIGATION",
      updatedAt: this.clock.now().toISOString(),
      proposal: {
        evidence: input.evidence,
        agentId: actor.agentId,
        originalBody: input.outcome === "DRAFT" ? input.body : null,
        editedBody: null,
        language: input.outcome === "DRAFT" ? input.language : null,
        reason: input.outcome === "NEEDS_INVESTIGATION" ? input.reason : null,
      },
      instructions: previous?.state === "RETURNED" ? previous.instructions : null,
      ...(previous?.ccOverride !== undefined ? { ccOverride: previous.ccOverride } : {}),
      replyId: null,
      disposition: null,
    };
    await this.save(scope, id, next, actor.userId, "proposed", tx, actor.agentId);
    await this.storeGeneration(scope, id, next.revision, next.revision, tx);
    await this.kv.set({ ...key, value: { fingerprint, revision: next.revision } }, tx);
    return this.pointer(next);
  }

  async command(id: string, raw: unknown, ctx: UseCaseContext) {
    const parsed = CustomerSupportReviewCommandSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException("Check the review action");
    }
    const input = parsed.data;
    return this.uow.withinTransaction(async (tx) => {
      const { scope, userId } = await this.access.requireOperator(ctx, tx);
      if (!(await this.access.canReview(scope, userId, tx))) {
        throw new ForbiddenException("A designated customer support reviewer is required");
      }
      const ticket = await this.ticket(scope, id, tx);
      const confirmationKey =
        input.action === "approve" || input.action === "approve-channel"
          ? revisionKey(
              scope,
              id,
              `confirmation:${supportId([userId, input.confirmation.idempotencyKey])}`
            )
          : null;
      const previousApproval = confirmationKey && (await this.kv.get(confirmationKey, tx));
      if (previousApproval) {
        const receipt = receiptSchema.parse(previousApproval.value);
        if (receipt.fingerprint !== supportId([input])) {
          throw new ConflictException("This confirmation already belongs to another review");
        }
        return {
          review: this.pointer(await this.revision(scope, id, receipt.revision, tx)),
          replyId: receipt.replyId,
        };
      }
      const current = await this.current(scope, id, tx);
      if (
        !current ||
        ticket.version !== input.ticketVersion ||
        current.revision !== input.reviewRevision ||
        !isSupportTicketOpen(ticket.status)
      ) {
        throw staleTicket();
      }
      const anchor = await this.reviewAnchor(scope, id, tx);
      const freshness = this.freshness(current, ticket.version, anchor);
      const proposalReady = current.state === "AWAITING_REVIEW" && freshness === "CURRENT";
      if (
        (input.action === "edit" ||
          input.action === "approve" ||
          input.action === "approve-channel") &&
        !proposalReady
      ) {
        throw staleTicket();
      }
      if (freshness === "ANSWERED" || (current.state === "APPROVED" && freshness === "CURRENT")) {
        throw new ConflictException("This review was already approved");
      }

      const next = {
        ...current,
        anchor,
        revision: current.revision + 1,
        ticketVersion: ticket.version,
        updatedAt: this.clock.now().toISOString(),
      };
      switch (input.action) {
        case "edit":
          if (confidentialPattern.test(input.body)) {
            throw new BadRequestException("Remove credentials and code excerpts from the reply");
          }
          next.proposal = { ...current.proposal, editedBody: input.body };
          await this.storeGeneration(
            scope,
            id,
            next.revision,
            await this.proposalRevision(scope, id, current, tx),
            tx
          );
          break;
        case "return":
          next.state = "RETURNED";
          next.instructions = input.instructions;
          if (input.ccOverride !== undefined) {
            next.ccOverride = input.ccOverride;
          }
          break;
        case "discard":
          next.state = "DISCARDED";
          break;
        case "manual":
          next.state = "MANUAL";
          break;
        case "approve":
        case "approve-channel": {
          const body = current.proposal.editedBody ?? current.proposal.originalBody;
          if (
            !body ||
            input.confirmation.body !== body ||
            input.confirmation.version !== ticket.version
          ) {
            throw new ConflictException("Confirm the current saved reply");
          }
          let replyId: string;
          if (input.action === "approve-channel") {
            if (!this.channels) {
              throw new ConflictException("This support channel is unavailable");
            }
            replyId = (await this.channels.operatorReply(id, input.confirmation, ctx, tx)).id;
          } else {
            replyId = (await this.replies.approve(id, input.confirmation, ctx, tx)).replyId;
          }
          next.state = "APPROVED";
          next.replyId = replyId;
          delete next.ccOverride;
          next.disposition = body === current.proposal.originalBody ? "USED" : "EDITED";
          break;
        }
      }
      await this.save(scope, id, next, userId, input.action, tx);
      if (confirmationKey) {
        await this.kv.set(
          {
            ...confirmationKey,
            value: {
              fingerprint: supportId([input]),
              revision: next.revision,
              replyId: next.replyId,
            },
          },
          tx
        );
      }
      return { review: this.pointer(next), replyId: next.replyId };
    });
  }

  private async ticket(scope: SupportScope, id: string, tx?: TransactionContext) {
    const queue = { ...scope, kind: "CUSTOMER" as const };
    const ticket = tx
      ? await this.tickets.findForUpdate(queue, id, tx)
      : await this.tickets.find(queue, id);
    if (!ticket?.customer) {
      throw new NotFoundException("Customer conversation not found");
    }
    return ticket;
  }

  private async current(scope: SupportScope, id: string, tx?: TransactionContext) {
    const item = await this.kv.get(currentKey(scope, id), tx);
    if (!item) {
      return null;
    }
    return this.revision(
      scope,
      id,
      CustomerSupportReviewPointerSchema.parse(item.value).revision,
      tx
    );
  }

  private async revision(
    scope: SupportScope,
    id: string,
    revision: number,
    tx?: TransactionContext
  ) {
    const [item, anchor] = await Promise.all([
      this.kv.get(revisionKey(scope, id, `revision:${revision}`), tx),
      this.kv.get(revisionKey(scope, id, `anchor:${revision}`), tx),
    ]);
    return {
      ...CustomerSupportReviewRevisionSchema.parse(item?.value),
      ...(anchor ? { anchor: anchorSchema.parse(anchor.value) } : {}),
    };
  }

  private freshness(review: StoredRevision, ticketVersion: number, current?: ReviewAnchor) {
    if (!review.anchor || !current) {
      return review.ticketVersion === ticketVersion ? "CURRENT" : "NEW_MESSAGE";
    }
    if (review.anchor.appliedMessages !== current.appliedMessages) {
      return "NEW_MESSAGE";
    }
    return review.anchor.acceptedReplies === current.acceptedReplies ? "CURRENT" : "ANSWERED";
  }

  private async isCurrentRevision(
    scope: SupportScope,
    id: string,
    review: StoredRevision,
    ticketVersion: number,
    tx?: TransactionContext
  ) {
    const anchor = review.anchor ? await this.reviewAnchor(scope, id, tx) : undefined;
    return this.freshness(review, ticketVersion, anchor) === "CURRENT";
  }

  private async reviewAnchor(scope: SupportScope, id: string, tx?: TransactionContext) {
    return (
      (await this.channels?.reviewAnchor(scope, id, tx)) ??
      this.replies.reviewAnchor({ ...scope, ticketId: id }, tx)
    );
  }

  private async proposalRevision(
    scope: SupportScope,
    id: string,
    review: CustomerSupportReviewRevision,
    tx?: TransactionContext
  ) {
    if (review.proposal.editedBody === null) {
      return review.revision;
    }
    const row = await this.kv.get(revisionKey(scope, id, "proposal-generation"), tx);
    const parsed = generationSchema.safeParse(row?.value);
    const marker = parsed.success ? parsed.data : undefined;
    // Older writers append public revisions without advancing the private notice marker.
    let candidate = review;
    while (candidate.revision !== marker?.revision && candidate.proposal.editedBody !== null) {
      candidate = await this.revision(scope, id, candidate.revision - 1, tx);
    }
    return candidate.revision === marker?.revision ? marker.generation : candidate.revision;
  }

  private storeGeneration(
    scope: SupportScope,
    id: string,
    revision: number,
    generation: number,
    tx: TransactionContext
  ) {
    return this.kv.set(
      { ...revisionKey(scope, id, "proposal-generation"), value: { revision, generation } },
      tx
    );
  }

  private pointer(review: CustomerSupportReviewRevision): CustomerSupportReviewPointer {
    const { revision, state, ticketVersion, updatedAt } = review;
    return { revision, state, ticketVersion, updatedAt };
  }

  private async save(
    scope: SupportScope,
    id: string,
    review: StoredRevision,
    userId: string,
    action: string,
    tx: TransactionContext,
    agentId?: string
  ) {
    const { anchor, ...revision } = review;
    await this.kv.set(
      { ...revisionKey(scope, id, `revision:${review.revision}`), value: revision },
      tx
    );
    if (anchor) {
      await this.kv.set(
        { ...revisionKey(scope, id, `anchor:${review.revision}`), value: anchor },
        tx
      );
    }
    await this.kv.set({ ...currentKey(scope, id), value: this.pointer(review) }, tx);
    await this.audit.log(
      {
        tenantId: scope.tenantId,
        userId,
        entityType: "SupportTicket",
        entityId: id,
        action: `helpdesk.customer.review.${action}`,
        metadata: {
          workspaceId: scope.workspaceId,
          revision: review.revision,
          state: review.state,
          agentId,
          disposition: review.disposition,
        },
      },
      tx
    );
    if (action !== "edit") {
      await this.outbox.enqueue(
        {
          tenantId: scope.tenantId,
          eventType: CUSTOMER_SUPPORT_REVIEW_CHANGED,
          payload: {
            workspaceId: scope.workspaceId,
            ticketId: id,
            reviewRevision: review.revision,
            state: review.state,
          },
        },
        tx
      );
    }
  }
}
