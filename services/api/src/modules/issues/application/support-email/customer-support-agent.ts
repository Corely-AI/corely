import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  type OnModuleInit,
  Optional,
} from "@nestjs/common";
import {
  ProposeCustomerSupportReplySchema,
  CustomerChannelSchema,
  SupportAgentConversationSchema,
  SupportAgentListInputSchema,
  SupportAgentListSchema,
  SupportAgentReadInputSchema,
  scheduledSupportOperations,
  type CustomerSupportReviewPointer,
  type SupportAgentWorkReason,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { CliAgentOperations, type CliAgentActor } from "../../../identity/public";
import { redactSupportAgentText } from "../../domain/support-agent-redaction";
import { isSupportTicketOpen, type SupportTicket } from "../../domain/support-ticket.rules";
import {
  SUPPORT_TICKET_REPOSITORY,
  type SupportScope,
  type SupportTicketRepositoryPort,
} from "../ports/support-ticket-repository.port";
import { CustomerSupportAccessService } from "../support/customer-support-access.service";
import { CustomerChannelConversations } from "../support/customer-channel-conversations";
import { CustomerSupportReviews } from "./customer-support-reviews";
import { SUPPORT_EMAIL_INBOX_STORE, type SupportEmailInboxStore } from "./support-email-inbox.port";
import { SUPPORT_EMAIL_REPLY_STORE, type SupportEmailReplyStore } from "./support-email-reply.port";

const audience = "scheduled-support";
const messageLimit = 8;
const bodyLimit = 4_000;

@Injectable()
export class CustomerSupportAgent implements OnModuleInit {
  constructor(
    private readonly operations: CliAgentOperations,
    private readonly access: CustomerSupportAccessService,
    private readonly reviews: CustomerSupportReviews,
    @Inject(SUPPORT_TICKET_REPOSITORY) private readonly tickets: SupportTicketRepositoryPort,
    @Inject(SUPPORT_EMAIL_INBOX_STORE) private readonly inbox: SupportEmailInboxStore,
    @Inject(SUPPORT_EMAIL_REPLY_STORE) private readonly replies: SupportEmailReplyStore,
    @Optional() private readonly channels?: CustomerChannelConversations
  ) {}

  onModuleInit() {
    this.operations.register({
      id: scheduledSupportOperations.list,
      audience,
      description:
        "List eligible customer support work. Follow nextCursor even when a page is empty.",
      input: SupportAgentListInputSchema,
      authorize: (actor, tx) => this.authorize(actor, tx),
      execute: ({ cursor, limit }, actor, tx) => this.list(actor, cursor, limit, tx),
    });
    this.operations.register({
      id: scheduledSupportOperations.read,
      audience,
      description: "Read a bounded and redacted eligible customer conversation.",
      input: SupportAgentReadInputSchema,
      authorize: (actor, tx) => this.authorize(actor, tx),
      execute: ({ ticketId }, actor, tx) => this.read(actor, ticketId, tx),
    });
    this.operations.register({
      id: scheduledSupportOperations.propose,
      audience,
      description:
        "Submit a version-bound support proposal or request investigation for a human reviewer.",
      input: ProposeCustomerSupportReplySchema,
      authorize: (actor, tx) => this.authorize(actor, tx),
      execute: (input, actor, tx) =>
        this.reviews.propose(input, actor, tx, async (ticket) => {
          // The proposal owner checks review freshness under this same ticket lock.
          if (!(await this.work(actor, ticket, undefined, tx, 1))) {
            throw new ConflictException(
              "This support conversation is no longer eligible for a proposal"
            );
          }
        }),
    });
  }

  private async authorize(actor: CliAgentActor, tx: TransactionContext) {
    const { scope } = await this.access.requireOperator(actor, tx);
    if (!(await this.access.readSettings(scope, tx)).replyProposalsEnabled) {
      throw new ForbiddenException("Scheduled support operations are disabled in this workspace");
    }
  }

  private async list(
    scope: SupportScope,
    cursor: string | undefined,
    limit: number,
    tx: TransactionContext
  ) {
    const candidates = await this.tickets.scanOpenCustomerEmailIds(
      scope,
      cursor,
      limit + 1,
      tx,
      Boolean(this.channels)
    );
    const ids = candidates.slice(0, limit);
    const pointers = await this.reviews.stateFor(scope, ids);
    const items = [];
    for (const ticketId of ids) {
      const ticket = await this.tickets.find({ ...scope, kind: "CUSTOMER" }, ticketId, tx);
      if (!ticket) {
        continue;
      }
      const work = await this.work(scope, ticket, pointers.get(ticketId), tx, 1);
      if (work) {
        items.push({ ticketId, ticketVersion: ticket.version, reason: work.reason });
      }
    }
    return SupportAgentListSchema.parse({
      items,
      nextCursor: candidates.length > limit ? ids.at(-1) : null,
    });
  }

  private async read(scope: SupportScope, ticketId: string, tx: TransactionContext) {
    const ticket = await this.tickets.findForUpdate({ ...scope, kind: "CUSTOMER" }, ticketId, tx);
    if (!ticket?.customer || ticket.customer.channel === "MANUAL") {
      throw new NotFoundException("Customer support conversation not found");
    }
    const review = await this.reviews.workState(scope, ticketId, tx);
    const work = await this.work(scope, ticket, review, tx, messageLimit + 1);
    if (!work) {
      throw new ConflictException(
        "This support conversation is no longer eligible for investigation"
      );
    }
    const messages = work.chatMessages ?? [
      ...work.receipts.flatMap(({ payload, updatedAt }) =>
        payload
          ? [
              {
                direction: "INBOUND" as const,
                surfacedAt: updatedAt.getTime(),
                sentAt: payload.sentAt,
                subject: payload.subject,
                body: payload.body,
              },
            ]
          : []
      ),
      ...work.replies.flatMap((reply) =>
        reply.status === "SENT"
          ? [
              {
                direction: "OUTBOUND" as const,
                surfacedAt: Date.parse(reply.approvedAt),
                sentAt: reply.approvedAt,
                subject: reply.subject,
                body: reply.body,
              },
            ]
          : []
      ),
    ];
    const currentMessages = messages
      .sort((a, b) => b.surfacedAt - a.surfacedAt)
      .slice(0, messageLimit)
      .sort((a, b) => a.sentAt.localeCompare(b.sentAt));
    return SupportAgentConversationSchema.parse({
      ticketId,
      ticketVersion: ticket.version,
      locale: work.receipts.find(({ payload }) => payload?.locale)?.payload?.locale ?? "und",
      reviewerInstructions:
        work.reason === "RETURNED" && review?.instructions
          ? redactSupportAgentText(review.instructions, 2_000)
          : null,
      truncated:
        messages.length > messageLimit ||
        currentMessages.some(({ body }) => body.length > bodyLimit),
      messages: currentMessages.map(({ direction, sentAt, subject, body }) => ({
        direction,
        sentAt,
        subject: redactSupportAgentText(subject, 160, body),
        body: redactSupportAgentText(body, bodyLimit, subject),
      })),
    });
  }

  private async work(
    scope: SupportScope,
    ticket: SupportTicket,
    pointer: CustomerSupportReviewPointer | null | undefined,
    tx: TransactionContext,
    take: number
  ) {
    if (
      !ticket.customer ||
      ticket.customer.channel === "MANUAL" ||
      !isSupportTicketOpen(ticket.status)
    ) {
      return null;
    }
    const current =
      pointer && (await this.reviews.isCurrent(scope, ticket.id, ticket.version, tx))
        ? pointer
        : null;
    if (current && current.state !== "RETURNED") {
      return null;
    }
    const reason: SupportAgentWorkReason =
      current?.state === "RETURNED"
        ? "RETURNED"
        : ticket.status === "REOPENED"
          ? "REOPENED"
          : "NEW";
    if (CustomerChannelSchema.safeParse(ticket.customer.channel).success) {
      const recent = await this.channels?.investigationMessages(scope, ticket.id, take, tx);
      if (!recent?.length) {
        return null;
      }
      return {
        reason,
        chatMessages: recent.map((message, index) => ({ ...message, surfacedAt: index })),
        receipts: [],
        replies: [],
      };
    }
    const receipts = await this.inbox.latestApplied(scope, ticket.id, take, tx);
    const latest = receipts[0];
    if (!latest?.payload) {
      return null;
    }
    const replies = await this.replies.list({ ...scope, ticketId: ticket.id }, tx);
    if (
      replies.some(
        ({ status, approvedAt, providerId }) =>
          status === "PENDING" ||
          status === "ACCEPTED" ||
          status === "UNCERTAIN" ||
          ((status === "SENT" || providerId) &&
            Date.parse(approvedAt) >= latest.updatedAt.getTime())
      ) ||
      (!replies.length && ticket.respondedAt && ticket.respondedAt >= latest.updatedAt)
    ) {
      return null;
    }
    return { reason, receipts, replies };
  }
}
