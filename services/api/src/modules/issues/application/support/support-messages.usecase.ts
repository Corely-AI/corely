import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  PostSupportMessageSchema,
  SupportNotificationTypes,
  type PostSupportMessage,
  type SupportTicketDetail,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type UnitOfWorkPort,
  type UseCaseContext,
  type TransactionContext,
} from "@corely/kernel";
import { CLOCK_PORT_TOKEN, type ClockPort } from "@/shared/ports/clock.port";
import { PUBLISHED_PROCEDURES, type PublishedProcedureReader } from "../../../knowledge/public";
import { isSupportTicketOpen } from "../../domain/support-ticket.rules";
import {
  SUPPORT_TICKET_REPOSITORY,
  type SupportTicketPatch,
  type SupportTicketRepositoryPort,
} from "../ports/support-ticket-repository.port";
import { SupportAccessService } from "./support-access.service";
import { supportId } from "./support-projection";
import { SupportTicketsUseCase } from "./support-tickets.usecase";

/**
 * Ticket conversation. A REPLY is visible to the requester; an INTERNAL note is stored with a
 * separate visibility, is never loaded for requesters and never triggers a notification.
 */
@Injectable()
export class SupportMessagesUseCase {
  constructor(
    private readonly access: SupportAccessService,
    private readonly tickets: SupportTicketsUseCase,
    @Inject(SUPPORT_TICKET_REPOSITORY) private readonly repo: SupportTicketRepositoryPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(PUBLISHED_PROCEDURES)
    private readonly procedures: Pick<PublishedProcedureReader, "detailPublished">
  ) {}

  async post(ticketId: string, raw: unknown, ctx: UseCaseContext): Promise<SupportTicketDetail> {
    const parsed = PostSupportMessageSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException("Write a message of up to 4000 characters");
    }
    const input = parsed.data;
    await this.uow.withinTransaction(async (tx) => {
      const auth = await this.access.authorize(ctx, tx);
      // A reply can change status and the response clock. Read them after any concurrent command.
      const ticket = await this.repo.findForUpdate(auth.scope, ticketId, tx);
      const own = ticket?.requesterUserId === auth.userId && auth.canReadOwn;
      if (!ticket || (!auth.canManage && !own)) {
        throw new NotFoundException("Ticket not found");
      }
      if (!auth.canManage) {
        if (input.visibility !== "REPLY" || !auth.canSubmit) {
          throw new ForbiddenException("Support queue permission required");
        }
        if (!isSupportTicketOpen(ticket.status)) {
          // A retry of a reply that was accepted before the ticket closed is acknowledged.
          const replayId = supportId([ticketId, auth.userId, "message", input.idempotencyKey]);
          const replies = await this.repo.listMessages(auth.scope, ticketId, "REPLY");
          if (replies.some((message) => message.id === replayId)) {
            return;
          }
          throw new ConflictException({
            message: "Reopen the ticket before replying",
            code: "Helpdesk:TICKET_CLOSED",
          });
        }
      }
      const now = this.clock.now();
      const messageId = supportId([ticketId, auth.userId, "message", input.idempotencyKey]);
      const reply = input.visibility === "REPLY";
      const fromRequester = ticket.requesterUserId === auth.userId;
      if (reply && auth.canManage && !fromRequester && (input.draftOutcome || input.draftSources)) {
        const messages = await this.repo.listMessages(auth.scope, ticketId, "REPLY");
        if (messages.some((message) => message.id === messageId)) {
          return;
        }
        await this.checkDraftSources(
          input.draftSources,
          { ...auth.scope, userId: auth.userId },
          ticket.requesterUserId,
          tx
        );
      }
      const inserted = await this.repo.insertMessage(
        auth.scope,
        {
          id: messageId,
          ticketId,
          visibility: input.visibility,
          body: input.body,
          authorUserId: auth.userId,
          createdAt: now,
        },
        tx
      );
      if (!inserted) {
        // Same author, ticket and key: the earlier attempt already did everything below.
        return;
      }
      await this.repo.addActivity(
        auth.scope,
        ticketId,
        {
          id: messageId,
          event: reply ? "REPLIED" : "NOTE_ADDED",
          actorUserId: auth.userId,
          createdAt: now,
          detail: { messageId },
        },
        tx
      );
      await this.audit.log(
        {
          tenantId: auth.scope.tenantId,
          userId: auth.userId,
          action: reply ? "helpdesk.ticket.replied" : "helpdesk.ticket.note-added",
          entityType: "SupportTicket",
          entityId: ticketId,
          // The message text is not copied into the audit trail.
          metadata: {
            workspaceId: auth.scope.workspaceId,
            messageId,
            ...(reply && !fromRequester && input.draftOutcome
              ? { draftOutcome: input.draftOutcome }
              : {}),
          },
        },
        tx
      );
      if (!reply) {
        // Internal notes leave the ticket row untouched so the requester sees no trace.
        return;
      }
      const patch: SupportTicketPatch = { updatedAt: now };
      if (fromRequester) {
        if (ticket.status === "WAITING") {
          patch.status = "IN_PROGRESS";
        }
      } else if (!ticket.respondedAt) {
        // The first requester-visible support reply stops the response clock.
        patch.respondedAt = now;
      }
      await this.repo.update(auth.scope, ticketId, null, patch, tx);
      const recipient = fromRequester ? ticket.assigneeUserId : ticket.requesterUserId;
      if (recipient && recipient !== auth.userId) {
        await this.tickets.notify(
          auth.scope,
          ticketId,
          {
            userId: recipient,
            audience: fromRequester ? "queue" : "requester",
            type: fromRequester
              ? SupportNotificationTypes.requesterReply
              : SupportNotificationTypes.reply,
            title: fromRequester
              ? "The requester replied to a support ticket"
              : "Support replied to your ticket",
            dedupeKey: `helpdesk.message:${messageId}`,
          },
          tx
        );
      }
    });
    return this.tickets.detail(ticketId, ctx);
  }

  private async checkDraftSources(
    sources: PostSupportMessage["draftSources"],
    agent: UseCaseContext,
    requesterId: string | null,
    tx: TransactionContext
  ) {
    try {
      if (requesterId && sources) {
        const requester = { ...agent, userId: requesterId };
        const current = await Promise.all(
          sources.map(async ({ id, version }) => {
            const [agentView, requesterView] = await Promise.all([
              this.procedures.detailPublished(id, agent, tx),
              this.procedures.detailPublished(id, requester, tx),
            ]);
            return (
              agentView.published.version === version && requesterView.published.version === version
            );
          })
        );
        if (current.every(Boolean)) {
          return;
        }
      }
    } catch (error) {
      if (!(error instanceof ForbiddenException || error instanceof NotFoundException)) {
        throw error;
      }
    }
    throw new ConflictException({
      message:
        "A draft source changed or is no longer available. Clear the reply and generate a fresh draft.",
      code: "Helpdesk:DRAFT_SOURCE_CHANGED",
    });
  }
}
