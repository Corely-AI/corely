import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import {
  CustomerChannelMessageInputSchema,
  CustomerChannelMessageSchema,
  CustomerChannelPageQuerySchema,
  CustomerChannelReviewReplySchema,
  CustomerChannelSchema,
  CustomerThreadIdSchema,
  SUPPORT_TICKET_MAX_ATTACHMENTS,
  type CustomerChannel,
  type CustomerChannelMessageInput,
} from "@corely/contracts";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import {
  AUDIT_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { z } from "zod";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { isSupportTicketOpen, type SupportTicket } from "../../domain/support-ticket.rules";
import {
  SUPPORT_TICKET_REPOSITORY,
  type SupportScope,
  type SupportTicketRepositoryPort,
} from "../ports/support-ticket-repository.port";
import { CustomerSupportAccessService } from "./customer-support-access.service";
import { CustomerSupportUseCase } from "./customer-support.usecase";
import { staleTicket, supportId } from "./support-projection";

export type CustomerChannelPrincipal = SupportScope & {
  channel: CustomerChannel;
  subjectId: string;
  siteId?: string;
};
export const CUSTOMER_CHANNEL_LOCK = Symbol("CUSTOMER_CHANNEL_LOCK");
export interface CustomerChannelLock {
  lock(parts: string[], tx: TransactionContext): Promise<void>;
}

const threadRecord = z.object({
  subjectId: z.string(),
  channel: CustomerChannelSchema,
  messageIds: z.array(CustomerThreadIdSchema).max(200),
  acceptanceOrder: z.number().int().nonnegative().optional(),
});
const messageRecord = CustomerChannelMessageSchema.extend({
  fingerprint: z.string(),
  acceptedOrder: z.number().int().positive().optional(),
  heldScreenshot: CustomerChannelMessageInputSchema.shape.screenshot,
});
type Thread = z.infer<typeof threadRecord>;
type Message = z.infer<typeof messageRecord>;
const ticketScope = (scope: SupportScope) => ({ ...scope, kind: "CUSTOMER" as const });
const roots = (scope: SupportScope) => ({
  tenantId: scope.tenantId,
  moduleId: "issues",
  scope: "workspace:" + scope.workspaceId + ":customer-channel",
});
const threads = (scope: SupportScope) => roots(scope);
const ownerIndex = (actor: CustomerChannelPrincipal) => ({
  ...roots(actor),
  scope: roots(actor).scope + ":owner:" + supportId([actor.channel, actor.subjectId]),
});
const messages = (scope: SupportScope, id: string) => ({
  ...roots(scope),
  scope: roots(scope).scope + ":thread:" + id,
});
const threadKey = (scope: SupportScope, key: string) => ({ ...threads(scope), key });
const maxThreads = 30;
// Fall back to the original message positions for rows written before acceptance was recorded.
const nextAcceptanceOrder = (thread: Thread) =>
  Math.max(thread.acceptanceOrder ?? 0, thread.messageIds.length) + 1;

@Injectable()
export class CustomerChannelConversations {
  constructor(
    private readonly access: CustomerSupportAccessService,
    private readonly customers: CustomerSupportUseCase,
    @Inject(SUPPORT_TICKET_REPOSITORY) private readonly tickets: SupportTicketRepositoryPort,
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort,
    @Inject(CUSTOMER_CHANNEL_LOCK) private readonly locks: CustomerChannelLock,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async available(
    actor: Pick<CustomerChannelPrincipal, "tenantId" | "workspaceId" | "channel" | "siteId">,
    tx?: TransactionContext
  ) {
    const settings = await this.access.readSettings(actor, tx);
    return (
      (actor.channel !== "WEB_CHAT" ||
        (settings.websiteChatEnabled === true &&
          Boolean(actor.siteId) &&
          settings.websiteChatSiteId === actor.siteId)) &&
      (await this.access.isEnabled(actor, tx))
    );
  }

  async matchesWebsiteSite(scope: SupportScope, siteId: string) {
    return (await this.access.readSettings(scope)).websiteChatSiteId === siteId;
  }

  async start(actor: CustomerChannelPrincipal, raw: unknown) {
    const input = CustomerChannelMessageInputSchema.parse(raw);
    const id = supportId([
      actor.tenantId,
      actor.workspaceId,
      actor.channel,
      actor.subjectId,
      input.idempotencyKey,
    ]);
    await this.addInbound(actor, id, input, true);
    return this.read(actor, id, {});
  }

  async followUp(actor: CustomerChannelPrincipal, id: string, raw: unknown) {
    await this.addInbound(actor, id, CustomerChannelMessageInputSchema.parse(raw), false);
    return this.read(actor, id, {});
  }

  async list(actor: CustomerChannelPrincipal, raw: unknown) {
    const query = CustomerChannelPageQuerySchema.parse(raw);
    const items = (await this.kv.list(ownerIndex(actor))).sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.key.localeCompare(b.key)
    );
    const after = query.after ?? 0;
    const slice = items.slice(after, after + query.limit);
    const tickets = await Promise.all(slice.map(({ key }) => this.ticket(actor, key)));
    return {
      threads: tickets.map((ticket) => this.summary(ticket)),
      nextAfter: after + slice.length < items.length ? after + slice.length : null,
    };
  }

  async read(actor: CustomerChannelPrincipal, id: string, raw: unknown) {
    const row = await this.owned(actor, id);
    return this.page(actor, id, row, raw, false);
  }

  async attachment(actor: CustomerChannelPrincipal, id: string, attachmentId: string) {
    const thread = await this.owned(actor, id);
    if (!thread.messageIds.includes(attachmentId))
      throw new NotFoundException("Attachment not found");
    const message = await this.message(actor, id, attachmentId);
    if (message.screenshotId !== attachmentId || message.state !== "VISIBLE") {
      throw new NotFoundException("Attachment not found");
    }
    return this.customers.ownedAttachmentUrl(actor, id, attachmentId);
  }

  async operatorRead(id: string, raw: unknown, ctx: UseCaseContext) {
    const { scope } = await this.reviewer(ctx);
    return this.page(scope, id, await this.thread(scope, id), raw, true);
  }

  async operatorReply(
    id: string,
    raw: unknown,
    ctx: UseCaseContext,
    transaction?: TransactionContext
  ) {
    const input = CustomerChannelReviewReplySchema.parse(raw);
    const approve = async (tx: TransactionContext) => {
      const { scope, userId } = await this.reviewer(ctx, tx);
      const ticket = await this.ticket(scope, id, tx);
      const thread = await this.thread(scope, id, tx);
      const messageId = supportId([id, "review", userId, input.idempotencyKey]);
      const fingerprint = supportId([input.version, input.body]);
      if (await this.replayed(scope, id, messageId, fingerprint, tx)) return { id: messageId };
      if (input.version !== ticket.version || !isSupportTicketOpen(ticket.status))
        throw staleTicket();
      const reviews = await this.kv.list({ ...messages(scope, id), keys: thread.messageIds }, tx);
      if (
        !reviews.some(({ value }) => {
          const message = messageRecord.parse(value);
          return message.direction === "INBOUND" && message.state === "VISIBLE";
        })
      ) {
        throw new ConflictException("Review the pending message before replying");
      }
      const now = this.clock.now();
      if (
        !(await this.tickets.update(
          ticketScope(scope),
          id,
          ticket.version,
          {
            respondedAt: ticket.respondedAt ?? now,
            updatedAt: now,
          },
          tx
        ))
      )
        throw staleTicket();
      await this.append(
        scope,
        id,
        thread,
        {
          id: messageId,
          direction: "OUTBOUND",
          body: input.body,
          createdAt: now.toISOString(),
          state: "VISIBLE",
          screenshotId: null,
          fingerprint,
        },
        tx
      );
      await this.recordAudit(scope, id, userId, "reply-approved", tx);
      return { id: messageId };
    };
    return transaction ? approve(transaction) : this.uow.withinTransaction(approve);
  }

  /** Shared with the scoped agent adapter after it rechecks grant and ticket freshness. */
  async investigationMessages(
    scope: SupportScope,
    id: string,
    limit: number,
    tx: TransactionContext
  ) {
    const thread = await this.thread(scope, id, tx);
    const rows = new Map(
      (await this.kv.list({ ...messages(scope, id), keys: thread.messageIds }, tx)).map(
        ({ key, value }) => [key, messageRecord.parse(value)] as const
      )
    );
    const visible = thread.messageIds
      .flatMap((key, index) => {
        const message = rows.get(key);
        return message?.state === "VISIBLE"
          ? [{ message, order: message.acceptedOrder ?? index + 1 }]
          : [];
      })
      .sort((a, b) => a.order - b.order)
      .map(({ message }) => message);
    if (visible.at(-1)?.direction !== "INBOUND") return [];
    return visible.slice(-limit).map(({ direction, createdAt, body }) => ({
      direction,
      sentAt: createdAt,
      subject: "",
      body,
    }));
  }

  async reviewAnchor(scope: SupportScope, id: string, tx?: TransactionContext) {
    const row = await this.kv.get(threadKey(scope, id), tx);
    if (!row) {
      return null;
    }
    const thread = threadRecord.parse(row.value);
    const stored = thread.messageIds.length
      ? await this.kv.list({ ...messages(scope, id), keys: thread.messageIds }, tx)
      : [];
    const directions = stored
      .map(({ value }) => messageRecord.parse(value))
      .filter(({ state }) => state === "VISIBLE")
      .map(({ direction }) => direction);
    return {
      appliedMessages: directions.filter((direction) => direction === "INBOUND").length,
      acceptedReplies: directions.filter((direction) => direction === "OUTBOUND").length,
    };
  }

  async moderate(
    id: string,
    messageId: string,
    action: "release" | "dismiss",
    version: number,
    ctx: UseCaseContext
  ) {
    await this.uow.withinTransaction(async (tx) => {
      const { scope, userId } = await this.reviewer(ctx, tx);
      await this.locks.lock([scope.tenantId, scope.workspaceId, id], tx);
      const ticket = await this.ticket(scope, id, tx);
      const message = await this.message(scope, id, messageId, tx);
      if (ticket.version !== version || message.state !== "PENDING_REVIEW") throw staleTicket();
      const { heldScreenshot, ...publicMessage } = message;
      let screenshotId: string | null = null;
      let acceptedOrder: number | undefined;
      if (action === "release") {
        await this.customers.noteIncomingChannelMessage(scope, id, tx);
        const thread = await this.thread(scope, id, tx);
        acceptedOrder = nextAcceptanceOrder(thread);
        await this.kv.set(
          { ...threadKey(scope, id), value: { ...thread, acceptanceOrder: acceptedOrder } },
          tx
        );
        if (heldScreenshot) {
          const staged = await this.customers.stageIncomingImage(
            scope,
            id,
            this.decodeImage(heldScreenshot)
          );
          await this.customers.registerIncomingImage(scope, id, messageId, staged, tx);
          screenshotId = messageId;
        }
      }
      await this.kv.set(
        {
          ...messages(scope, id),
          key: messageId,
          value: {
            ...publicMessage,
            screenshotId,
            state: action === "release" ? "VISIBLE" : "DISMISSED",
            ...(acceptedOrder ? { acceptedOrder } : { body: "" }),
          },
        },
        tx
      );
      await this.recordAudit(scope, id, userId, action, tx);
    });
  }

  private async addInbound(
    actor: CustomerChannelPrincipal,
    id: string,
    input: CustomerChannelMessageInput,
    initial: boolean
  ) {
    if (!initial) await this.owned(actor, id);
    const messageId = supportId([id, "visitor", input.idempotencyKey]);
    const fingerprint = supportId([input.body, input.screenshot ?? null]);
    const image = input.screenshot ? this.decodeImage(input.screenshot) : null;
    const quarantined = (input.body.match(/https?:\/\/|www\./giu)?.length ?? 0) > 3;
    await this.uow.withinTransaction(async (tx) => {
      // The owner index is bounded. A consistent owner→ticket lock order also serializes retries.
      if (initial)
        await this.locks.lock(
          [actor.tenantId, actor.workspaceId, actor.channel, actor.subjectId],
          tx
        );
      await this.locks.lock([actor.tenantId, actor.workspaceId, id], tx);
      if (await this.replayed(actor, id, messageId, fingerprint, tx)) return;
      if (!(await this.available(actor, tx)))
        throw new ConflictException("Support intake is paused");
      let thread: Thread;
      if (initial) {
        const index = ownerIndex(actor);
        if ((await this.kv.list(index, tx)).length >= maxThreads) {
          throw new HttpException("Conversation limit reached", HttpStatus.TOO_MANY_REQUESTS);
        }
        thread = { channel: actor.channel, subjectId: actor.subjectId, messageIds: [] };
        const title =
          actor.channel === "WEB_CHAT" ? "Website support request" : "Mobile support request";
        const created = await this.customers.recordQuestion(
          actor,
          {
            id,
            channel: actor.channel,
            title,
            description: quarantined ? "A message is waiting for intake review." : input.body,
            deferResponseClock: quarantined,
            contact: {
              name: actor.channel === "WEB_CHAT" ? "Website visitor" : "Mobile customer",
              email: null,
            },
          },
          null,
          tx
        );
        if (!created) throw new ConflictException("Conversation already exists");
        await this.kv.set({ ...index, key: id, value: true }, tx);
      } else {
        // Reviewer replies and moderation hold this row before reading the message index.
        // Take the same lock here even when a held message won't change the Issue version.
        await this.ticket(actor, id, tx);
        thread = await this.owned(actor, id, tx);
        if (!quarantined) {
          await this.customers.noteIncomingChannelMessage(actor, id, tx);
        }
      }
      if (image) {
        const history = thread.messageIds.length
          ? await this.kv.list({ ...messages(actor, id), keys: thread.messageIds }, tx)
          : [];
        if (
          history.filter(({ value }) => {
            const message = messageRecord.parse(value);
            return message.screenshotId || message.heldScreenshot;
          }).length >= SUPPORT_TICKET_MAX_ATTACHMENTS
        ) {
          throw new UnprocessableEntityException("This conversation reached its screenshot limit");
        }
        if (!quarantined) {
          const staged = await this.customers.stageIncomingImage(actor, id, image);
          await this.customers.registerIncomingImage(actor, id, messageId, staged, tx);
        }
      }
      await this.append(
        actor,
        id,
        thread,
        {
          id: messageId,
          direction: "INBOUND",
          body: input.body,
          fingerprint,
          createdAt: this.clock.now().toISOString(),
          screenshotId: image && !quarantined ? messageId : null,
          ...(image && quarantined ? { heldScreenshot: input.screenshot } : {}),
          state: quarantined ? "PENDING_REVIEW" : "VISIBLE",
        },
        tx
      );
      await this.recordAudit(actor, id, "system", quarantined ? "quarantined" : "received", tx);
    });
  }

  private decodeImage(input: NonNullable<CustomerChannelMessageInput["screenshot"]>) {
    const bytes = Buffer.from(input.base64, "base64");
    const png = input.contentType === "image/png";
    const signature = Buffer.from(png ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255]);
    if (
      bytes.toString("base64") !== input.base64 ||
      !bytes.subarray(0, signature.length).equals(signature)
    ) {
      throw new BadRequestException("Upload a PNG or JPEG screenshot");
    }
    return {
      bytes,
      contentType: input.contentType,
      filename: png ? "screenshot.png" : "screenshot.jpg",
    };
  }

  private async page(
    scope: SupportScope,
    id: string,
    thread: Thread,
    raw: unknown,
    privileged: boolean
  ) {
    const query = CustomerChannelPageQuerySchema.parse(raw);
    const after = query.after ?? 0;
    const keys = thread.messageIds.slice(after, after + query.limit);
    const rows = new Map(
      (keys.length ? await this.kv.list({ ...messages(scope, id), keys }) : []).map(
        ({ key, value }) => [key, messageRecord.parse(value)] as const
      )
    );
    const items = keys.map((key) => {
      const message = rows.get(key);
      if (!message) throw new NotFoundException("Message not found");
      const visible = privileged || message.state === "VISIBLE";
      return CustomerChannelMessageSchema.parse({
        ...message,
        body: visible ? message.body : "",
        screenshotId: visible ? message.screenshotId : null,
      });
    });
    return {
      thread: this.summary(await this.ticket(scope, id)),
      messages: items,
      nextAfter: after + keys.length < thread.messageIds.length ? after + keys.length : null,
    };
  }

  private summary(ticket: SupportTicket) {
    return {
      id: ticket.id,
      version: ticket.version,
      status: isSupportTicketOpen(ticket.status) ? ("OPEN" as const) : ("RESOLVED" as const),
      createdAt: ticket.createdAt.toISOString(),
      updatedAt: ticket.updatedAt.toISOString(),
    };
  }

  private async reviewer(ctx: UseCaseContext, tx?: TransactionContext) {
    const operator = await this.access.requireOperator(ctx, tx);
    if (!(await this.access.canReview(operator.scope, operator.userId, tx))) {
      throw new ForbiddenException("Customer support review permission required");
    }
    return operator;
  }

  private async ticket(scope: SupportScope, id: string, tx?: TransactionContext) {
    const ticket = tx
      ? await this.tickets.findForUpdate(ticketScope(scope), id, tx)
      : await this.tickets.find(ticketScope(scope), id);
    if (!CustomerChannelSchema.safeParse(ticket?.customer?.channel).success || !ticket)
      throw new NotFoundException("Conversation not found");
    return ticket;
  }

  private async thread(scope: SupportScope, id: string, tx?: TransactionContext) {
    const row = await this.kv.get(threadKey(scope, CustomerThreadIdSchema.parse(id)), tx);
    if (!row) throw new NotFoundException("Conversation not found");
    return threadRecord.parse(row.value);
  }

  private async owned(actor: CustomerChannelPrincipal, id: string, tx?: TransactionContext) {
    const thread = await this.thread(actor, id, tx);
    if (thread.subjectId !== actor.subjectId || thread.channel !== actor.channel) {
      throw new NotFoundException("Conversation not found");
    }
    return thread;
  }

  private async message(scope: SupportScope, id: string, key: string, tx?: TransactionContext) {
    const row = await this.kv.get({ ...messages(scope, id), key }, tx);
    if (!row) throw new NotFoundException("Message not found");
    return messageRecord.parse(row.value);
  }

  private async replayed(
    scope: SupportScope,
    id: string,
    key: string,
    fingerprint: string,
    tx: TransactionContext
  ) {
    const row = await this.kv.get({ ...messages(scope, id), key }, tx);
    if (!row) return false;
    if (messageRecord.parse(row.value).fingerprint !== fingerprint) {
      throw new ConflictException("This message key already belongs to different content");
    }
    return true;
  }

  private async append(
    scope: SupportScope,
    id: string,
    thread: Thread,
    message: Message,
    tx: TransactionContext
  ) {
    if (thread.messageIds.length >= 200)
      throw new ConflictException("Conversation message limit reached");
    const acceptedOrder = message.state === "VISIBLE" ? nextAcceptanceOrder(thread) : undefined;
    await this.kv.set(
      {
        ...messages(scope, id),
        key: message.id,
        value: acceptedOrder ? { ...message, acceptedOrder } : message,
      },
      tx
    );
    await this.kv.set(
      {
        ...threadKey(scope, id),
        value: {
          ...thread,
          messageIds: [...thread.messageIds, message.id],
          ...(acceptedOrder ? { acceptanceOrder: acceptedOrder } : {}),
        },
      },
      tx
    );
  }

  private recordAudit(
    scope: SupportScope,
    id: string,
    userId: string,
    action: string,
    tx: TransactionContext
  ) {
    return this.audit.log(
      {
        tenantId: scope.tenantId,
        userId,
        action: "helpdesk.channel." + action,
        entityType: "SupportTicket",
        entityId: id,
        metadata: { workspaceId: scope.workspaceId },
      },
      tx
    );
  }
}
