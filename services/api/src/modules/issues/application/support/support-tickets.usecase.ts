import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  SUPPORT_TICKET_MAX_ATTACHMENTS,
  SubmitSupportTicketSchema,
  SupportNotificationTypes,
  SupportResponseDueEvent,
  SupportResponseDuePayloadSchema,
  SupportTicketCommandSchema,
  SupportTicketListQuerySchema,
  type SubmitSupportTicket,
  type SupportTicketDetail,
  type SupportTicketList,
} from "@corely/contracts";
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
import { CLOCK_PORT_TOKEN, type ClockPort } from "@/shared/ports/clock.port";
import {
  canRequesterReopen,
  isSupportTicketOpen,
  responseDueAt,
  type SupportTicket,
} from "../../domain/support-ticket.rules";
import {
  ISSUE_ATTACHMENT_REPOSITORY_PORT,
  type IssueAttachmentRepositoryPort,
} from "../ports/issue-attachment-repository.port";
import {
  SUPPORT_NOTIFIER,
  SUPPORT_TICKET_REPOSITORY,
  type SupportNotifierPort,
  type SupportScope,
  type SupportTicketRepositoryPort,
} from "../ports/support-ticket-repository.port";
import { canAttach } from "./support-projection";
import { SupportAccessService, type SupportAuthorization } from "./support-access.service";
import { SupportLinksService } from "./support-links.service";
import { staleTicket, supportId, toHistory, toMessage, toTicketItem } from "./support-projection";
import { SupportSettingsStore } from "./support-settings.store";
import { planTicketCommand, type SupportNotice } from "./support-ticket-commands";

const invalid = (message: string) => new BadRequestException(message);

/**
 * Helpdesk tickets: intake, the requester's own view, the agent queue and the ticket commands.
 * Each command re-authorizes inside its transaction and writes state, history, audit, events
 * and notifications together.
 */
@Injectable()
export class SupportTicketsUseCase {
  constructor(
    private readonly access: SupportAccessService,
    @Inject(SUPPORT_TICKET_REPOSITORY) private readonly repo: SupportTicketRepositoryPort,
    @Inject(ISSUE_ATTACHMENT_REPOSITORY_PORT)
    private readonly attachments: IssueAttachmentRepositoryPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    private readonly settings: SupportSettingsStore,
    private readonly links: SupportLinksService,
    @Inject(SUPPORT_NOTIFIER) private readonly notifications: SupportNotifierPort
  ) {}

  async submit(raw: unknown, ctx: UseCaseContext): Promise<SupportTicketDetail> {
    const auth = await this.access.authorize(ctx);
    if (!auth.canSubmit) {
      throw new ForbiddenException("Ticket submission permission required");
    }
    const parsed = SubmitSupportTicketSchema.safeParse(raw);
    if (!parsed.success) {
      throw invalid("Choose a category and describe the problem");
    }
    const input = parsed.data;
    // Requester, tenant and workspace come from the trusted context, never from the body.
    const id = supportId([
      auth.scope.tenantId,
      auth.scope.workspaceId,
      auth.userId,
      "ticket",
      input.idempotencyKey,
    ]);
    const now = this.clock.now();
    await this.uow.withinTransaction(async (tx) => {
      // Permission may have been revoked since the first check: decide again inside the write.
      if (!(await this.access.authorize(ctx, tx)).canSubmit) {
        throw new ForbiddenException("Ticket submission permission required");
      }
      const { responseTargetHours } = await this.settings.get(auth.scope, tx);
      const ticket: SupportTicket = {
        id,
        ...auth.scope,
        category: input.category,
        title: input.title,
        description: input.description,
        status: "NEW",
        priority: "MEDIUM",
        version: 0,
        requesterUserId: auth.userId,
        assigneeUserId: null,
        clockStartedAt: now,
        responseDueAt: responseDueAt(now, responseTargetHours),
        respondedAt: null,
        resolvedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      if (!(await this.repo.insert(ticket, tx))) {
        return;
      }
      await this.repo.addActivity(
        auth.scope,
        id,
        { id, event: "CREATED", actorUserId: auth.userId, createdAt: now },
        tx
      );
      await this.audit.log(
        {
          tenantId: auth.scope.tenantId,
          userId: auth.userId,
          action: "helpdesk.ticket.submitted",
          entityType: "SupportTicket",
          entityId: id,
          metadata: { workspaceId: auth.scope.workspaceId, category: input.category },
        },
        tx
      );
      await this.enqueueResponseDue(ticket, tx);
    });
    return this.detail(id, ctx);
  }

  async list(raw: unknown, ctx: UseCaseContext): Promise<SupportTicketList> {
    const auth = await this.access.authorize(ctx);
    const parsed = SupportTicketListQuerySchema.safeParse(raw);
    if (!parsed.success) {
      throw invalid("Unsupported ticket filter");
    }
    const query = parsed.data;
    const open = query.open === undefined ? undefined : query.open === "true";
    const queue = query.view === "queue";
    if (queue ? !auth.canManage : !auth.canReadOwn) {
      throw new ForbiddenException("Helpdesk permission required");
    }
    const now = this.clock.now();
    const { items, total } = await this.repo.list(
      auth.scope,
      {
        status: query.status,
        open,
        category: query.category,
        q: query.q,
        ...(queue
          ? {
              priority: query.priority,
              assigneeUserId:
                query.assignee === undefined
                  ? undefined
                  : query.assignee === "unassigned"
                    ? null
                    : query.assignee === "me"
                      ? auth.userId
                      : query.assignee,
              overdueAt: query.overdue ? now : undefined,
            }
          : { requesterUserId: auth.userId }),
      },
      { page: query.page, pageSize: query.pageSize }
    );
    return {
      items: items.map((ticket) => toTicketItem(ticket, now, queue)),
      total,
      page: query.page,
      pageSize: query.pageSize,
      canSubmit: auth.canSubmit,
      canManage: auth.canManage,
    };
  }

  /** Returns the ticket when the caller may see it. Agents see all; requesters only their own. */
  async visible(auth: SupportAuthorization, id: string, tx?: TransactionContext) {
    const ticket = await this.repo.find(auth.scope, id, tx);
    const own = ticket?.requesterUserId === auth.userId && auth.canReadOwn;
    if (!ticket || (!auth.canManage && !own)) {
      throw new NotFoundException("Ticket not found");
    }
    return { ticket, asAgent: auth.canManage };
  }

  async detail(id: string, ctx: UseCaseContext): Promise<SupportTicketDetail> {
    const auth = await this.access.authorize(ctx);
    const { ticket, asAgent } = await this.visible(auth, id);
    const own = ticket.requesterUserId === auth.userId;
    const [messages, attachments, activity, links] = await Promise.all([
      // Requesters are only ever handed REPLY rows; internal notes are not loaded for them.
      this.repo.listMessages(auth.scope, id, asAgent ? undefined : "REPLY"),
      this.attachments.listByIssue(auth.scope.tenantId, id),
      asAgent ? this.repo.listActivity(auth.scope, id) : [],
      asAgent ? this.links.list(auth, id) : [],
    ]);
    return {
      ticket: {
        ...toTicketItem(ticket, this.clock.now(), asAgent),
        description: ticket.description,
      },
      viewer: asAgent ? "SUPPORT" : "REQUESTER",
      canReply: asAgent || (auth.canSubmit && isSupportTicketOpen(ticket.status)),
      canReopen: canRequesterReopen(ticket.status) && (asAgent || (own && auth.canSubmit)),
      messages: messages.map((message) => toMessage(message, ticket, auth.userId, asAgent)),
      attachments: attachments.map(({ id: attachmentId, mimeType, sizeBytes }) => ({
        id: attachmentId,
        mimeType,
        sizeBytes,
      })),
      canAttach: canAttach(ticket, auth) && attachments.length < SUPPORT_TICKET_MAX_ATTACHMENTS,
      history: toHistory(activity),
      links,
    };
  }

  /** Reader used by the reply-draft assistant: requester-visible text only, agents only. */
  async draftSource(id: string, ctx: UseCaseContext) {
    const auth = await this.access.requireManage(ctx);
    const { ticket } = await this.visible(auth, id);
    return {
      scope: auth.scope,
      requesterUserId: ticket.requesterUserId,
      title: ticket.title,
      description: ticket.description,
    };
  }

  async command(id: string, raw: unknown, ctx: UseCaseContext): Promise<SupportTicketDetail> {
    const parsed = SupportTicketCommandSchema.safeParse(raw);
    if (!parsed.success) {
      throw invalid("Unsupported ticket change");
    }
    const input = parsed.data;
    await this.uow.withinTransaction(async (tx) => {
      const auth = await this.access.authorize(ctx, tx);
      const { ticket, asAgent } = await this.visible(auth, id, tx);
      if (ticket.version !== input.version) {
        throw staleTicket();
      }
      const now = this.clock.now();
      const change = await planTicketCommand(input, ticket, auth, asAgent, now, tx, {
        canWorkQueue: (userId, inner) => this.access.canWorkQueue(auth.scope, userId, inner),
        responseTargetHours: async (inner) =>
          (await this.settings.get(auth.scope, inner)).responseTargetHours,
      });
      if (!change) {
        return;
      }
      if (!(await this.repo.update(auth.scope, id, input.version, change.patch, tx))) {
        throw staleTicket();
      }
      const version = input.version + 1;
      await this.repo.addActivity(
        auth.scope,
        id,
        {
          id: supportId([id, "activity", version]),
          event: change.event,
          actorUserId: auth.userId,
          createdAt: now,
          detail: change.detail,
        },
        tx
      );
      await this.audit.log(
        {
          tenantId: auth.scope.tenantId,
          userId: auth.userId,
          action: `helpdesk.ticket.${input.action}`,
          entityType: "SupportTicket",
          entityId: id,
          metadata: { workspaceId: auth.scope.workspaceId, version, ...change.detail },
        },
        tx
      );
      if (change.patch.clockStartedAt) {
        await this.enqueueResponseDue({ ...ticket, ...change.patch } as SupportTicket, tx);
      }
      if (change.notify && change.notify.userId !== auth.userId) {
        await this.notify(
          auth.scope,
          id,
          { ...change.notify, dedupeKey: `helpdesk.${input.action}:${id}:${version}` },
          tx
        );
      }
    });
    return this.detail(id, ctx);
  }

  private async enqueueResponseDue(ticket: SupportTicket, tx: TransactionContext) {
    if (!ticket.clockStartedAt || !ticket.responseDueAt) {
      return;
    }
    await this.outbox.enqueue(
      {
        tenantId: ticket.tenantId,
        eventType: SupportResponseDueEvent,
        payload: {
          workspaceId: ticket.workspaceId,
          ticketId: ticket.id,
          clockStartedAt: ticket.clockStartedAt.toISOString(),
        },
        availableAt: ticket.responseDueAt,
      },
      tx
    );
  }

  /**
   * In-app notification without ticket text. The recipient must still hold the matching
   * Helpdesk access; the dedupe key makes a retried command or event deliver at most once.
   */
  async notify(
    scope: SupportScope,
    ticketId: string,
    input: SupportNotice & { dedupeKey: string },
    tx: TransactionContext
  ) {
    const allowed =
      (input.audience === "requester" &&
        (await this.access.canFollowOwn(scope, input.userId, tx))) ||
      (await this.access.canWorkQueue(scope, input.userId, tx));
    if (!allowed) {
      return;
    }
    await this.notifications.publish(
      {
        ...scope,
        recipientUserIds: [input.userId],
        type: input.type,
        severity: "info",
        title: input.title,
        resource: {
          module: "helpdesk",
          entityType: "support-ticket",
          entityId: ticketId,
          url: `/support/tickets/${ticketId}`,
        },
        dedupeKey: input.dedupeKey,
        createdAt: this.clock.now().toISOString(),
      },
      tx
    );
  }

  /**
   * Handles the delayed response-due event. It reminds the assignee once per clock and does
   * nothing when the ticket was answered, resolved, reopened (a newer clock) or is unassigned.
   */
  async deliverResponseReminder(tenantId: string, raw: unknown): Promise<void> {
    const { workspaceId, ticketId, clockStartedAt } = SupportResponseDuePayloadSchema.parse(raw);
    const scope = { tenantId, workspaceId };
    if (!(await this.access.isEnabled(tenantId))) {
      return;
    }
    await this.uow.withinTransaction(async (tx) => {
      // Hold the row so a reply or reassignment either lands first and is seen here, or waits.
      const ticket = await this.repo.findForUpdate(scope, ticketId, tx);
      if (
        !ticket?.assigneeUserId ||
        ticket.respondedAt ||
        !isSupportTicketOpen(ticket.status) ||
        ticket.clockStartedAt?.toISOString() !== clockStartedAt
      ) {
        return;
      }
      // One reminder per clock, whoever is assigned when it fires or is redelivered. The claim
      // rolls back with the transaction if publishing fails.
      const claimed = await this.repo.claimActivity(
        scope,
        ticketId,
        {
          id: supportId([ticketId, "response-due", clockStartedAt]),
          event: "RESPONSE_REMINDER_SENT",
          actorUserId: null,
          createdAt: this.clock.now(),
        },
        tx
      );
      if (!claimed) {
        return;
      }
      await this.notify(
        scope,
        ticketId,
        {
          userId: ticket.assigneeUserId,
          audience: "queue",
          type: SupportNotificationTypes.responseDue,
          title: "A support ticket is past its response target",
          dedupeKey: `helpdesk.response-due:${ticketId}:${clockStartedAt}`,
        },
        tx
      );
    });
  }
}
