import { randomUUID } from "node:crypto";
import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  AddCustomerSupportNoteSchema,
  CustomerSupportEmailReceivedPayloadSchema,
  CustomerSupportListQuerySchema,
  CustomerSupportResponseDueEvent,
  CustomerSupportNoticeRefreshEvent,
  LogCustomerSupportQuestionSchema,
  SupportAttachmentCleanupEvent,
  SupportNotificationTypes,
  SupportResponseDuePayloadSchema,
  SupportTicketCommandSchema,
  type CustomerSupportChannel,
  type CustomerSupportDetail,
  type CustomerSupportList,
  type LogCustomerSupportQuestion,
  type CustomerSupportTicketContact,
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
import { SUPPORT_TICKET_DOCUMENT_PREFIX } from "@corely/domain";
import { CLOCK_PORT_TOKEN, type ClockPort } from "@/shared/ports/clock.port";
import {
  isSupportTicketOpen,
  responseDueAt,
  responseTargetOf,
  supportTicketReference,
  type SupportTicket,
} from "../../domain/support-ticket.rules";
import {
  ISSUE_ATTACHMENT_REPOSITORY_PORT,
  type IssueAttachmentRepositoryPort,
} from "../ports/issue-attachment-repository.port";
import { SUPPORT_FILES, type SupportFilesPort } from "../ports/support-files.port";
import {
  SUPPORT_NOTIFIER,
  SUPPORT_TICKET_REPOSITORY,
  type SupportActivity,
  type SupportNotifierPort,
  type SupportScope,
  type SupportTicketRepositoryPort,
} from "../ports/support-ticket-repository.port";
import { CustomerSupportAccessService } from "./customer-support-access.service";
import { staleTicket, supportId, toHistory, toMessage } from "./support-projection";
import { planTicketCommand } from "./support-ticket-commands";
import type { SupportEmailImage } from "../support-email/support-email-inbox.port";

type Operator = Awaited<ReturnType<CustomerSupportAccessService["requireOperator"]>>;
type CustomerTicket = SupportTicket & { customer: NonNullable<SupportTicket["customer"]> };
const customerScope = (scope: SupportScope) => ({ ...scope, kind: "CUSTOMER" as const });

function asCustomerTicket(ticket: SupportTicket | null): CustomerTicket {
  if (!ticket?.customer) {
    throw new NotFoundException("Customer conversation not found");
  }
  return { ...ticket, customer: ticket.customer };
}

@Injectable()
export class CustomerSupportUseCase {
  constructor(
    private readonly access: CustomerSupportAccessService,
    @Inject(SUPPORT_TICKET_REPOSITORY) private readonly repo: SupportTicketRepositoryPort,
    @Inject(ISSUE_ATTACHMENT_REPOSITORY_PORT)
    private readonly attachments: IssueAttachmentRepositoryPort,
    @Inject(SUPPORT_FILES) private readonly files: SupportFilesPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(SUPPORT_NOTIFIER) private readonly notifications: SupportNotifierPort
  ) {}

  async list(raw: unknown, ctx: UseCaseContext): Promise<CustomerSupportList> {
    const { scope, userId } = await this.access.requireOperator(ctx);
    const parsed = CustomerSupportListQuerySchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException("Unsupported customer queue filter");
    }
    const { page, pageSize, status, open, priority, assignee, overdue, q } = parsed.data;
    const now = this.clock.now();
    const { items, total } = await this.repo.list(
      scope,
      {
        status,
        open: open === undefined ? undefined : open === "true",
        priority,
        assigneeUserId: assignee === "me" ? userId : assignee === "unassigned" ? null : assignee,
        overdueAt: overdue ? now : undefined,
        q,
      },
      { page, pageSize }
    );
    return {
      items: items.map((item) => this.summary(asCustomerTicket(item), now)),
      total,
      page,
      pageSize,
    };
  }

  async detail(id: string, ctx: UseCaseContext): Promise<CustomerSupportDetail> {
    const { scope, userId } = await this.access.requireOperator(ctx);
    const ticket = asCustomerTicket(await this.repo.find(scope, id));
    const [messages, attachments, activity] = await Promise.all([
      this.repo.listMessages(scope, id),
      this.attachments.listByIssue(scope.tenantId, id),
      this.repo.listActivity(scope, id),
    ]);
    return {
      ticket: {
        ...this.summary(ticket, this.clock.now()),
        description: ticket.description,
        contact: ticket.customer.contact,
      },
      messages: messages.map((message) => toMessage(message, ticket, userId, true)),
      attachments: attachments.map(({ id: attachmentId, mimeType, sizeBytes }) => ({
        id: attachmentId,
        mimeType,
        sizeBytes,
      })),
      history: toHistory(activity),
    };
  }

  async log(raw: unknown, ctx: UseCaseContext) {
    const parsed = LogCustomerSupportQuestionSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException("Enter a contact email, title and customer question");
    }
    const { idempotencyKey, contact, ...question } = parsed.data;
    const id = await this.uow.withinTransaction(async (tx) => {
      const { scope, userId } = await this.access.requireOperator(ctx, tx);
      const ticketId = supportId([
        scope.tenantId,
        scope.workspaceId,
        "customer-ticket",
        userId,
        idempotencyKey,
      ]);
      await this.recordQuestion(
        scope,
        { ...question, contact, id: ticketId, channel: "MANUAL" },
        userId,
        tx
      );
      return ticketId;
    });
    return this.detail(id, ctx);
  }

  /** Shared queue intake for trusted channel adapters. Caller owns the transaction and dedupe key. */
  async recordQuestion(
    scope: SupportScope,
    input: Omit<LogCustomerSupportQuestion, "idempotencyKey" | "contact"> & {
      id: string;
      channel: CustomerSupportChannel;
      contact: CustomerSupportTicketContact;
      receivedAt?: Date;
      deferResponseClock?: boolean;
    },
    actorUserId: string | null,
    tx: TransactionContext
  ) {
    if (!(await this.access.isEnabled(scope, tx))) {
      throw new NotFoundException("Customer support is disabled in this workspace");
    }
    const { responseTargetHours } = await this.access.readSettings(scope, tx);
    const now = this.clock.now();
    const createdAt = input.receivedAt && input.receivedAt < now ? input.receivedAt : now;
    const ticket: CustomerTicket = {
      id: input.id,
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      category: "OTHER",
      customer: { contact: input.contact, channel: input.channel },
      title: input.title,
      description: input.description,
      status: "NEW",
      priority: "MEDIUM",
      version: 0,
      requesterUserId: null,
      assigneeUserId: null,
      clockStartedAt: input.deferResponseClock ? null : createdAt,
      responseDueAt: input.deferResponseClock
        ? null
        : responseDueAt(createdAt, responseTargetHours),
      respondedAt: null,
      resolvedAt: null,
      createdAt,
      updatedAt: now,
    };
    if (!(await this.repo.insert(ticket, tx))) {
      return false;
    }
    await this.repo.addActivity(
      customerScope(scope),
      ticket.id,
      {
        id: ticket.id,
        event: "CREATED",
        actorUserId,
        createdAt,
      },
      tx
    );
    await this.audit.log(
      {
        tenantId: scope.tenantId,
        userId: actorUserId ?? "system",
        action: "helpdesk.customer.logged",
        entityType: "SupportTicket",
        entityId: ticket.id,
        metadata: { workspaceId: scope.workspaceId, channel: input.channel },
      },
      tx
    );
    await this.enqueueResponseDue(ticket, tx);
    return true;
  }

  async emailParticipant(scope: SupportScope, id: string, tx?: TransactionContext) {
    const lookup = customerScope(scope);
    const ticket = tx
      ? await this.repo.findForUpdate(lookup, id, tx)
      : await this.repo.find(lookup, id);
    return ticket?.customer?.contact.email ?? null;
  }

  async noteIncomingEmail(scope: SupportScope, id: string, tx: TransactionContext) {
    const lookup = customerScope(scope);
    const ticket = asCustomerTicket(await this.repo.findForUpdate(lookup, id, tx));
    const now = this.clock.now();
    const reopen = !isSupportTicketOpen(ticket.status);
    const startClock = reopen || !ticket.clockStartedAt;
    const patch = {
      updatedAt: now,
      ...(ticket.status === "WAITING" ? { status: "IN_PROGRESS" as const } : {}),
      ...(reopen
        ? {
            status: "REOPENED" as const,
            resolvedAt: null,
            resolvedByUserId: null,
            closedAt: null,
            respondedAt: null,
          }
        : {}),
      ...(startClock
        ? {
            clockStartedAt: now,
            responseDueAt: responseDueAt(
              now,
              (await this.access.readSettings(scope, tx)).responseTargetHours
            ),
          }
        : {}),
    };
    if (!(await this.repo.update(lookup, id, ticket.version, patch, tx))) {
      throw staleTicket();
    }
    if (startClock) {
      await this.enqueueResponseDue({ ...ticket, ...patch }, tx);
    }
    return ticket.version + 1;
  }

  async noteIncomingChannelMessage(scope: SupportScope, id: string, tx: TransactionContext) {
    const version = await this.noteIncomingEmail(scope, id, tx);
    await this.enqueueNoticeRefresh(scope, id, tx);
    return version;
  }

  async stageIncomingImage(scope: SupportScope, ticketId: string, image: SupportEmailImage) {
    const attemptId = randomUUID();
    const expiresAt = new Date(this.clock.now().getTime() + 60 * 60_000);
    await this.outbox.enqueue({
      tenantId: scope.tenantId,
      eventType: SupportAttachmentCleanupEvent,
      payload: { workspaceId: scope.workspaceId, ticketId, attemptId, kind: "CUSTOMER" },
      availableAt: expiresAt,
    });
    const staged = await this.files.stage({ ...scope, id: ticketId }, image, attemptId);
    return { staged, expiresAt };
  }

  async registerIncomingImage(
    scope: SupportScope,
    ticketId: string,
    id: string,
    image: Awaited<ReturnType<CustomerSupportUseCase["stageIncomingImage"]>>,
    tx: TransactionContext
  ) {
    if (image.expiresAt <= this.clock.now()) {
      throw staleTicket();
    }
    const documentId = `${SUPPORT_TICKET_DOCUMENT_PREFIX}${ticketId}-${id.slice(0, 32)}`;
    await this.files.register({ ...scope, id: ticketId }, image.staged, tx, documentId);
    await this.attachments.createMany(
      [
        {
          id,
          issueId: ticketId,
          tenantId: scope.tenantId,
          commentId: null,
          documentId,
          kind: "IMAGE",
          mimeType: image.staged.contentType,
          sizeBytes: image.staged.sizeBytes,
          createdAt: this.clock.now(),
          createdByUserId: null,
        },
      ],
      tx
    );
  }

  async command(id: string, raw: unknown, ctx: UseCaseContext) {
    const parsed = SupportTicketCommandSchema.safeParse(raw);
    if (!parsed.success || (parsed.data.action === "status" && parsed.data.status === "CLOSED")) {
      throw new BadRequestException("Unsupported customer conversation change");
    }
    const input = parsed.data;
    await this.uow.withinTransaction(async (tx) => {
      const operator = await this.access.requireOperator(ctx, tx);
      const { scope } = operator;
      const ticket = asCustomerTicket(await this.repo.findForUpdate(scope, id, tx));
      if (ticket.version !== input.version) {
        throw staleTicket();
      }
      const now = this.clock.now();
      const change = await planTicketCommand(input, ticket, operator, true, now, tx, {
        canWorkQueue: (userId, inner) => this.access.canWorkQueue(scope, userId, inner),
        responseTargetHours: async (inner) =>
          (await this.access.readSettings(scope, inner)).responseTargetHours,
      });
      if (!change) {
        return;
      }
      const patch = change.patch;
      if (!(await this.repo.update(scope, id, input.version, patch, tx))) {
        throw staleTicket();
      }
      await this.recordOperatorActivity(
        operator,
        ticket,
        {
          id: supportId([id, "activity", input.version + 1]),
          event: change.event,
          actorUserId: operator.userId,
          createdAt: now,
          detail: change.detail,
        },
        input.action,
        tx
      );
      if (patch.clockStartedAt && patch.responseDueAt) {
        await this.enqueueResponseDue({ ...ticket, ...patch }, tx);
      }
      if (change.notify && change.notify.userId !== operator.userId) {
        await this.notify(
          scope,
          ticket.id,
          change.notify.userId,
          change.notify.type,
          input.action === "assign"
            ? "A customer conversation was assigned to you"
            : "A customer conversation was reopened",
          `customer-support:${input.action}:${id}:${input.version + 1}`,
          tx
        );
      }
      await this.enqueueNoticeRefresh(scope, id, tx);
    });
    return this.detail(id, ctx);
  }

  async addNote(id: string, raw: unknown, ctx: UseCaseContext) {
    const parsed = AddCustomerSupportNoteSchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException("Enter a private note");
    }
    const input = parsed.data;
    await this.uow.withinTransaction(async (tx) => {
      const operator = await this.access.requireOperator(ctx, tx);
      const { scope, userId } = operator;
      const ticket = asCustomerTicket(await this.repo.findForUpdate(scope, id, tx));
      const noteId = supportId([id, userId, "customer-note", input.idempotencyKey]);
      const now = this.clock.now();
      // An exact retry is acknowledged even though the first submission incremented the version.
      if (
        !(await this.repo.insertMessage(
          scope,
          {
            id: noteId,
            ticketId: id,
            authorUserId: userId,
            body: input.body,
            createdAt: now,
            visibility: "INTERNAL",
          },
          tx
        ))
      ) {
        return;
      }
      if (
        ticket.version !== input.version ||
        !(await this.repo.update(scope, id, input.version, { updatedAt: now }, tx))
      ) {
        throw staleTicket();
      }
      await this.recordOperatorActivity(
        operator,
        ticket,
        {
          id: noteId,
          event: "NOTE_ADDED",
          actorUserId: userId,
          createdAt: now,
        },
        "note.added",
        tx
      );
      await this.enqueueNoticeRefresh(scope, id, tx);
    });
    return this.detail(id, ctx);
  }

  async download(id: string, attachmentId: string, ctx: UseCaseContext) {
    const { scope } = await this.access.requireOperator(ctx);
    return this.ownedAttachmentUrl(scope, id, attachmentId);
  }

  /** Channel adapters must authorize the thread and the specific visible attachment first. */
  async ownedAttachmentUrl(scope: SupportScope, id: string, attachmentId: string) {
    asCustomerTicket(await this.repo.find(customerScope(scope), id));
    const attachment = (await this.attachments.listByIssue(scope.tenantId, id)).find(
      (item) => item.id === attachmentId
    );
    const url =
      attachment && (await this.files.downloadUrl({ ...scope, id }, attachment.documentId));
    if (!url) {
      throw new NotFoundException("Attachment not found");
    }
    return { url };
  }

  async deliverResponseReminder(tenantId: string, raw: unknown) {
    const { workspaceId, ticketId, clockStartedAt } = SupportResponseDuePayloadSchema.parse(raw);
    const scope = customerScope({ tenantId, workspaceId });
    await this.uow.withinTransaction(async (tx) => {
      if (
        !(await this.access.isEnabled(scope, tx)) ||
        (await this.access.readSettings(scope, tx)).notifications
      ) {
        return;
      }
      const ticket = await this.repo.findForUpdate(scope, ticketId, tx);
      if (
        !ticket?.assigneeUserId ||
        ticket.respondedAt ||
        !isSupportTicketOpen(ticket.status) ||
        ticket.clockStartedAt?.toISOString() !== clockStartedAt ||
        !(await this.access.canWorkQueue(scope, ticket.assigneeUserId, tx))
      ) {
        return;
      }
      const dedupeKey = `customer-support:response-due:${ticketId}:${clockStartedAt}`;
      const claimed = await this.repo.claimActivity(
        scope,
        ticketId,
        {
          id: supportId([dedupeKey]),
          event: "RESPONSE_REMINDER_SENT",
          actorUserId: null,
          createdAt: this.clock.now(),
        },
        tx
      );
      if (claimed) {
        await this.notify(
          scope,
          ticketId,
          ticket.assigneeUserId,
          SupportNotificationTypes.responseDue,
          "A customer conversation is past its response target",
          dedupeKey,
          tx
        );
      }
    });
  }

  async deliverIncomingEmailNotice(tenantId: string, raw: unknown) {
    const { workspaceId, ticketId, receiptId } =
      CustomerSupportEmailReceivedPayloadSchema.parse(raw);
    const scope = customerScope({ tenantId, workspaceId });
    await this.uow.withinTransaction(async (tx) => {
      const ticket = await this.repo.findForUpdate(scope, ticketId, tx);
      if (
        !ticket?.assigneeUserId ||
        !(await this.access.canWorkQueue(scope, ticket.assigneeUserId, tx))
      ) {
        return;
      }
      await this.notify(
        scope,
        ticketId,
        ticket.assigneeUserId,
        SupportNotificationTypes.requesterReply,
        "A customer replied to a support conversation",
        `customer-support:email:${receiptId}`,
        tx
      );
    });
  }

  private summary(ticket: CustomerTicket, now: Date): CustomerSupportList["items"][number] {
    return {
      id: ticket.id,
      kind: "CUSTOMER",
      channel: ticket.customer.channel,
      reference: supportTicketReference(ticket.id),
      title: ticket.title,
      status: ticket.status,
      version: ticket.version,
      createdAt: ticket.createdAt.toISOString(),
      updatedAt: ticket.updatedAt.toISOString(),
      resolvedAt: ticket.resolvedAt?.toISOString() ?? null,
      queue: {
        priority: ticket.priority,
        assigneeUserId: ticket.assigneeUserId,
        responseTarget:
          ticket.respondedAt || isSupportTicketOpen(ticket.status)
            ? responseTargetOf(ticket, now)
            : null,
      },
    };
  }

  private async recordOperatorActivity(
    { scope, userId }: Operator,
    ticket: CustomerTicket,
    activity: SupportActivity,
    action: string,
    tx: TransactionContext
  ) {
    await this.repo.addActivity(scope, ticket.id, activity, tx);
    await this.audit.log(
      {
        tenantId: scope.tenantId,
        userId,
        action: `helpdesk.customer.${action}`,
        entityType: "SupportTicket",
        entityId: ticket.id,
        metadata: {
          workspaceId: scope.workspaceId,
          version: ticket.version + 1,
          ...activity.detail,
        },
      },
      tx
    );
  }

  private async enqueueResponseDue(ticket: CustomerTicket, tx: TransactionContext) {
    if (!ticket.clockStartedAt || !ticket.responseDueAt) {
      return;
    }
    await this.outbox.enqueue(
      {
        tenantId: ticket.tenantId,
        eventType: CustomerSupportResponseDueEvent,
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

  private async notify(
    scope: SupportScope,
    id: string,
    userId: string,
    type: string,
    title: string,
    dedupeKey: string,
    tx: TransactionContext
  ) {
    if ((await this.access.readSettings(scope, tx)).notifications?.enabled === false) {
      return;
    }
    await this.notifications.publish(
      {
        tenantId: scope.tenantId,
        workspaceId: scope.workspaceId,
        recipientUserIds: [userId],
        type,
        severity: "info",
        title,
        resource: {
          module: "helpdesk",
          entityType: "support-ticket",
          entityId: id,
          url: `/support/customers/${id}`,
        },
        dedupeKey,
        createdAt: this.clock.now().toISOString(),
      },
      tx
    );
  }

  private async enqueueNoticeRefresh(
    scope: SupportScope,
    ticketId: string,
    tx: TransactionContext
  ) {
    if (!(await this.access.readSettings(scope, tx)).notifications?.enabled) {
      return;
    }
    await this.outbox.enqueue(
      {
        tenantId: scope.tenantId,
        eventType: CustomerSupportNoticeRefreshEvent,
        payload: { workspaceId: scope.workspaceId, ticketId },
        dispatch: "outbox-only",
      },
      tx
    );
  }
}
