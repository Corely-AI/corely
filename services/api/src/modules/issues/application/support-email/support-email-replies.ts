import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  ConfirmSupportEmailReplySchema,
  SUPPORT_EMAIL_REPLY_REQUESTED,
  CustomerSupportNoticeRefreshEvent,
  type SupportEmailReplyAddressing,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  EmailSendRejectedError,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type ClockPort,
  type OutboxPort,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { CLOCK_PORT_TOKEN } from "../../../../shared/ports/clock.port";
import { isSupportTicketOpen, type SupportTicket } from "../../domain/support-ticket.rules";
import { areAllowedSupportRecipients } from "../../domain/support-email-cc";
import { supportId } from "../support/support-projection";
import {
  SUPPORT_TICKET_REPOSITORY,
  type SupportTicketRepositoryPort,
} from "../ports/support-ticket-repository.port";
import { CustomerSupportAccessService } from "../support/customer-support-access.service";
import { SupportEmailInbox } from "./support-email-inbox";
import { SupportEmailRouting } from "./support-email-routing";
import {
  SUPPORT_EMAIL_REPLY_PROVIDER,
  SUPPORT_EMAIL_REPLY_STORE,
  type ReplyScope,
  type SupportEmailDeliveryEvent,
  type SupportEmailReplyProvider,
  type SupportEmailReplyRecord,
  type SupportEmailReplyStore,
} from "./support-email-reply.port";

export const SUPPORT_REPLY_TAG = "corely_support_reply";
const retryWindow = 23 * 60 * 60_000;
const leaseDuration = 60_000;
const stalledAfter = 15 * 60_000;
const failure = {
  failed: "PROVIDER_REJECTED",
  bounced: "BOUNCED",
  complained: "COMPLAINED",
} as const;
const payload = z.object({
  workspaceId: z.string().min(1),
  ticketId: z.string().min(1),
  replyId: z.string().regex(/^[0-9a-f]{64}$/),
  generation: z.number().int().nonnegative(),
});
const queueScope = (scope: ReplyScope) => ({ ...scope, kind: "CUSTOMER" as const });

function replyReferences(reply: SupportEmailReplyRecord) {
  let header = reply.messageId;
  const known = [...new Set(reply.references.filter((reference) => reference !== reply.messageId))];
  for (const reference of known.reverse()) {
    // Leave room for the header name and transport formatting within RFC line limits.
    if (header.length + reference.length + 1 > 900) {
      break;
    }
    header = `${reference} ${header}`;
  }
  return header;
}

@Injectable()
export class SupportEmailReplies {
  constructor(
    @Inject(SUPPORT_EMAIL_REPLY_STORE) private readonly store: SupportEmailReplyStore,
    @Inject(SUPPORT_EMAIL_REPLY_PROVIDER) private readonly provider: SupportEmailReplyProvider,
    @Inject(SUPPORT_TICKET_REPOSITORY) private readonly tickets: SupportTicketRepositoryPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    private readonly access: CustomerSupportAccessService,
    private readonly inbox: SupportEmailInbox,
    private readonly routing: SupportEmailRouting
  ) {}

  async reviewAnchor(scope: ReplyScope, tx?: TransactionContext) {
    const appliedMessages = await this.inbox.appliedMessageCount(scope, scope.ticketId, tx);
    const replies = await this.store.list(scope, tx);
    const acceptedReplies = replies.filter(
      (reply) => reply.providerId || reply.status === "ACCEPTED" || reply.status === "SENT"
    ).length;
    return { appliedMessages, acceptedReplies };
  }

  async list(ticketId: string, ctx: UseCaseContext, includeDetails = true) {
    const operator = await this.access.requireOperator(ctx);
    const scope = { ...operator.scope, ticketId };
    const ticket = this.requireEmail(await this.tickets.find(queueScope(scope), ticketId));
    const allowed = await this.access.canReview(scope, operator.userId);
    const context =
      allowed && isSupportTicketOpen(ticket.status) ? await this.addressing(scope) : null;
    return {
      version: ticket.version,
      addressing: context?.addressing ?? null,
      defaultCc: context && includeDetails ? await this.routing.replyDefaults(scope) : undefined,
      paused: !this.provider.dispatchEnabled,
      replies: await Promise.all(
        (await this.store.list(scope)).map(async (reply) => {
          const { id, version, from, to, subject, body, approvedBy, approvedAt, deliveredAt } =
            reply;
          const expired = this.expiredLease(reply);
          return {
            id,
            version,
            from,
            to,
            subject,
            body,
            approvedBy,
            approvedAt,
            deliveredAt,
            status: expired ? ("UNCERTAIN" as const) : reply.status,
            reason: expired ? ("ACK_UNKNOWN" as const) : reply.reason,
            canRecover:
              allowed &&
              Boolean(
                this.canLookup(reply) ||
                (this.provider.dispatchEnabled &&
                  reply.approvedBy === operator.userId &&
                  this.canRequeue(reply))
              ),
            ...(includeDetails && allowed
              ? {
                  cc: reply.cc ?? [],
                  ...((await this.canReplacePausedApproval(scope, reply, operator.userId))
                    ? { canReplace: true }
                    : {}),
                  canAcknowledgeUncertainty: this.canAcknowledgeUncertainty(reply),
                  uncertaintyAcknowledgedAt: reply.uncertaintyAcknowledgedAt ?? null,
                }
              : {}),
          };
        })
      ),
    };
  }

  approve(ticketId: string, raw: unknown, ctx: UseCaseContext, tx?: TransactionContext) {
    const parsed = ConfirmSupportEmailReplySchema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException("Confirm the exact support reply before sending");
    }
    const input = parsed.data;
    const cc = input.cc ?? [];
    const run = async (tx: TransactionContext) => {
      const { scope, userId } = await this.reviewer(ticketId, ctx, tx);
      const ticket = await this.lock(scope, tx);
      const id = supportId([
        scope.tenantId,
        scope.workspaceId,
        ticketId,
        userId,
        "email-reply",
        input.idempotencyKey,
      ]);
      const previous = await this.store.get(scope, id, tx);
      if (previous) {
        if (
          previous.version !== input.version ||
          previous.from !== input.from ||
          previous.to !== input.to ||
          previous.subject !== input.subject ||
          previous.body !== input.body ||
          JSON.stringify(previous.cc ?? []) !== JSON.stringify(cc)
        ) {
          throw new ConflictException("This confirmation was already used for a different reply");
        }
        return { replyId: id };
      }
      if (
        !this.provider.dispatchEnabled ||
        !isSupportTicketOpen(ticket.status) ||
        ticket.version !== input.version
      ) {
        throw new ConflictException("Support reply is paused or the conversation changed");
      }
      const route = await this.addressing(scope, tx);
      if (
        !route ||
        route.addressing.from !== input.from ||
        route.addressing.to !== input.to ||
        route.addressing.subject !== input.subject
      ) {
        throw new ConflictException("Support reply routing changed. Review it again.");
      }
      if (!areAllowedSupportRecipients(cc, [input.from, input.to, route.replyTo])) {
        throw new BadRequestException(
          "Review the copy recipients and remove support routing or customer addresses"
        );
      }
      const previousReplies = await this.store.list(scope, tx);
      for (const previousReply of previousReplies) {
        if (await this.canReplacePausedApproval(scope, previousReply, userId, tx)) {
          const retired = {
            ...previousReply,
            status: "FAILED" as const,
            reason: "REVIEW_REVOKED" as const,
          };
          await this.store.save(scope, retired, tx);
          await this.auditReply(scope, retired, "superseded", tx, userId);
        } else if (
          previousReply.status === "PENDING" ||
          previousReply.status === "ACCEPTED" ||
          previousReply.status === "UNCERTAIN"
        ) {
          throw new ConflictException("An earlier reply needs delivery confirmation");
        }
      }
      if (
        previousReplies.some(
          (reply) =>
            reply.to === input.to && (reply.reason === "BOUNCED" || reply.reason === "COMPLAINED")
        )
      ) {
        throw new ConflictException("The recipient rejected a previous reply");
      }
      const reply: SupportEmailReplyRecord = {
        id,
        version: input.version,
        ...route.addressing,
        body: input.body,
        cc,
        replyTo: route.replyTo,
        messageId: route.messageId,
        references: route.references,
        clockStartedAt: ticket.clockStartedAt?.toISOString() ?? null,
        approvedBy: userId,
        approvedAt: this.clock.now().toISOString(),
        status: "PENDING",
        reason: null,
        deliveredAt: null,
        firstAttemptAt: null,
        activeLease: null,
        leaseUntil: null,
        providerId: null,
        generation: 0,
      };
      await this.store.insert(scope, reply, tx);
      await this.auditReply(scope, reply, "approved", tx, userId);
      await this.enqueue(scope, reply, tx);
      return { replyId: id };
    };
    return tx ? run(tx) : this.uow.withinTransaction(run);
  }

  async recover(ticketId: string, replyId: string, ctx: UseCaseContext) {
    const work = await this.uow.withinTransaction(async (tx) => {
      const { scope, userId } = await this.reviewer(ticketId, ctx, tx);
      await this.lock(scope, tx);
      const reply = await this.store.get(scope, replyId, tx);
      if (!reply) {
        throw new NotFoundException("Support reply not found");
      }
      if (reply.providerId && this.canLookup(reply)) {
        return { scope, providerId: reply.providerId };
      }
      if (
        !this.provider.dispatchEnabled ||
        reply.approvedBy !== userId ||
        !this.canRequeue(reply)
      ) {
        throw new ConflictException("This reply cannot safely be retried");
      }
      const next = {
        ...reply,
        status: "PENDING" as const,
        reason: null,
        activeLease: null,
        leaseUntil: null,
        queuedAt: this.clock.now().toISOString(),
        generation: reply.generation + 1,
      };
      await this.store.save(scope, next, tx);
      await this.auditReply(scope, next, "requeued", tx, userId);
      await this.enqueue(scope, next, tx);
      return null;
    });
    if (work) {
      const event = await this.provider.lookup(work.providerId);
      if (!event) {
        throw new ServiceUnavailableException(
          "Delivery remains unconfirmed. Verify it with the approved mail operator."
        );
      }
      await this.recordProviderEvent(replyId, event);
    }
  }

  async acknowledgeUncertainty(ticketId: string, replyId: string, ctx: UseCaseContext) {
    await this.uow.withinTransaction(async (tx) => {
      const { scope, userId } = await this.reviewer(ticketId, ctx, tx);
      await this.lock(scope, tx);
      const reply = await this.store.get(scope, replyId, tx);
      if (!reply) {
        throw new NotFoundException("Support reply not found");
      }
      if (reply.uncertaintyAcknowledgedAt) {
        return;
      }
      if (!this.canAcknowledgeUncertainty(reply)) {
        throw new ConflictException("This reply does not need manual follow-up");
      }
      await this.store.save(
        scope,
        {
          ...reply,
          status: "UNCERTAIN",
          reason: "ACK_UNKNOWN",
          activeLease: null,
          leaseUntil: null,
          uncertaintyAcknowledgedAt: this.clock.now().toISOString(),
        },
        tx
      );
      await this.auditReply(scope, reply, "uncertainty-acknowledged", tx, userId);
    });
  }

  async dispatch(tenantId: string, raw: unknown) {
    const { workspaceId, ticketId, replyId, generation } = payload.parse(raw);
    const scope = { tenantId, workspaceId, ticketId };
    const work = await this.uow.withinTransaction(async (tx) => {
      const ticket = await this.lock(scope, tx);
      const current = await this.store.get(scope, replyId, tx);
      if (
        !current ||
        current.generation !== generation ||
        current.status !== "PENDING" ||
        current.activeLease
      ) {
        return null;
      }
      if (!this.provider.dispatchEnabled) {
        await this.store.save(scope, { ...current, reason: "PAUSED" }, tx);
        return null;
      }
      const status = current.firstAttemptAt ? "UNCERTAIN" : "FAILED";
      const route = await this.addressing(scope, tx);
      const reason = !(await this.access.canReview(scope, current.approvedBy, tx))
        ? "REVIEW_REVOKED"
        : !isSupportTicketOpen(ticket.status) || ticket.version !== current.version
          ? "CONVERSATION_CHANGED"
          : !route ||
              route.addressing.from !== current.from ||
              route.addressing.to !== current.to ||
              route.addressing.subject !== current.subject ||
              route.replyTo !== current.replyTo ||
              route.messageId !== current.messageId
            ? "ROUTE_CHANGED"
            : !this.inRetryWindow(current)
              ? "ACK_UNKNOWN"
              : null;
      if (reason) {
        await this.store.save(scope, { ...current, status, reason }, tx);
        await this.auditReply(scope, current, "dispatch-blocked", tx);
        return null;
      }
      const now = this.clock.now();
      const claimed = {
        ...current,
        firstAttemptAt: current.firstAttemptAt ?? now.toISOString(),
        activeLease: randomUUID(),
        leaseUntil: new Date(now.getTime() + leaseDuration).toISOString(),
      };
      await this.store.save(scope, claimed, tx);
      return { reply: claimed, firstAttempt: !current.firstAttemptAt };
    });
    if (!work) {
      return;
    }
    const { reply, firstAttempt } = work;
    let providerId: string | null = null;
    let explicitlyRejected = false;
    try {
      const sent = await this.provider.sendEmail({
        tenantId,
        to: [reply.to],
        ...(reply.cc?.length ? { cc: reply.cc } : {}),
        subject: reply.subject,
        text: reply.body,
        replyTo: reply.replyTo,
        headers: {
          "In-Reply-To": reply.messageId,
          References: replyReferences(reply),
        },
        idempotencyKey: `support-reply/${reply.id}`,
        tags: [{ name: SUPPORT_REPLY_TAG, value: reply.id }],
      });
      providerId = sent.providerMessageId;
    } catch (error) {
      // Rejection of a retry cannot disprove acceptance of an earlier request.
      explicitlyRejected = firstAttempt && error instanceof EmailSendRejectedError;
    }
    await this.uow.withinTransaction(async (tx) => {
      await this.lock(scope, tx);
      const current = await this.store.get(scope, reply.id, tx);
      if (!current || current.activeLease !== reply.activeLease) {
        return;
      }
      const knownProviderId = current.providerId ?? providerId;
      const delivery = knownProviderId
        ? ({ status: "ACCEPTED", reason: null, action: "accepted" } as const)
        : explicitlyRejected
          ? ({ status: "FAILED", reason: "PROVIDER_REJECTED", action: "rejected" } as const)
          : ({ status: "UNCERTAIN", reason: "ACK_UNKNOWN", action: "uncertain" } as const);
      const next = {
        ...current,
        providerId: knownProviderId,
        activeLease: null,
        leaseUntil: null,
        status: delivery.status,
        reason: delivery.reason,
      };
      await this.store.save(scope, next, tx);
      await this.auditReply(scope, next, delivery.action, tx);
    });
  }

  async recordProviderEvent(replyId: string, event: SupportEmailDeliveryEvent) {
    const scope = await this.store.locate(replyId);
    if (!scope) {
      return;
    }
    await this.uow.withinTransaction(async (tx) => {
      const ticket = await this.lock(scope, tx);
      const reply = await this.store.get(scope, replyId, tx);
      const from = (/<([^<>]+)>\s*$/.exec(event.from)?.[1] ?? event.from).trim().toLowerCase();
      if (
        !reply?.firstAttemptAt ||
        (reply.providerId && reply.providerId !== event.providerId) ||
        from !== reply.from.toLowerCase()
      ) {
        return;
      }
      const customer = reply.to.toLowerCase();
      const approved = new Set([
        customer,
        ...(reply.cc ?? []).map((address) => address.toLowerCase()),
      ]);
      const impacted = new Set(event.to.map((address) => address.toLowerCase()));
      if (!impacted.size || [...impacted].some((address) => !approved.has(address))) {
        return;
      }
      if (!impacted.has(customer)) {
        if (!reply.providerId) {
          await this.store.save(scope, { ...reply, providerId: event.providerId }, tx);
          await this.auditReply(scope, reply, "copy-delivery-observed", tx);
        }
        return;
      }
      if (event.messageId) {
        await this.inbox.registerOutboundReference(scope, scope.ticketId, event.messageId, tx);
      }
      if ((reply.status === "SENT" && event.status !== "complained") || reply.status === "FAILED") {
        return;
      }
      const delivered = event.status === "delivered";
      const now = this.clock.now();
      const eventTime = Date.parse(event.occurredAt ?? "");
      const deliveredAt =
        Number.isFinite(eventTime) &&
        eventTime >= Date.parse(reply.firstAttemptAt) &&
        eventTime <= now.getTime()
          ? new Date(eventTime)
          : now;
      const reason: SupportEmailReplyRecord["reason"] =
        event.status in failure
          ? failure[event.status as keyof typeof failure]
          : event.status === "delayed"
            ? "DELAYED"
            : null;
      if (reply.reason === "DELAYED" && event.status === "accepted") {
        return;
      }
      const next = {
        ...reply,
        providerId: event.providerId,
        activeLease: null,
        leaseUntil: null,
        deliveredAt: delivered ? deliveredAt.toISOString() : reply.deliveredAt,
        status: delivered
          ? ("SENT" as const)
          : reason && reason !== "DELAYED"
            ? ("FAILED" as const)
            : ("ACCEPTED" as const),
        reason,
      };
      if (
        next.status === reply.status &&
        next.reason === reply.reason &&
        reply.providerId === next.providerId
      ) {
        return;
      }
      await this.store.save(scope, next, tx);
      if (delivered) {
        const startsResponse =
          !ticket.respondedAt &&
          reply.clockStartedAt &&
          reply.clockStartedAt === ticket.clockStartedAt?.toISOString();
        await this.tickets.update(
          queueScope(scope),
          ticket.id,
          ticket.version,
          { updatedAt: now, ...(startsResponse ? { respondedAt: deliveredAt } : {}) },
          tx
        );
        await this.outbox.enqueue(
          {
            tenantId: scope.tenantId,
            eventType: CustomerSupportNoticeRefreshEvent,
            payload: { workspaceId: scope.workspaceId, ticketId: ticket.id },
            dispatch: "outbox-only",
          },
          tx
        );
      }
      await this.auditReply(scope, next, event.status, tx);
    });
  }

  private async reviewer(ticketId: string, ctx: UseCaseContext, tx: TransactionContext) {
    const operator = await this.access.requireOperator(ctx, tx);
    const scope = { ...operator.scope, ticketId };
    if (!(await this.access.canReview(scope, operator.userId, tx))) {
      throw new ForbiddenException("A configured support reviewer must confirm the reply");
    }
    return { scope, userId: operator.userId };
  }

  private async addressing(scope: ReplyScope, tx?: TransactionContext) {
    const identity = this.provider.identity;
    if (
      !identity ||
      identity.tenantId !== scope.tenantId ||
      identity.workspaceId !== scope.workspaceId
    ) {
      return null;
    }
    const context = await this.inbox.getReplyContext(scope, scope.ticketId, tx);
    if (
      !context?.messageId ||
      !areAllowedSupportRecipients([context.to], [identity.from, identity.replyTo])
    ) {
      return null;
    }
    const originalSubject = context.subject
      .replace(/[\p{Cc}]/gu, " ")
      .trim()
      .slice(0, 496);
    const subject = /^re:/i.test(originalSubject)
      ? originalSubject
      : `Re: ${originalSubject || "Support request"}`;
    const addressing: SupportEmailReplyAddressing = {
      from: identity.from,
      to: context.to,
      subject,
    };
    return {
      addressing,
      replyTo: identity.replyTo,
      messageId: context.messageId,
      references: context.references,
    };
  }

  private async lock(scope: ReplyScope, tx: TransactionContext) {
    return this.requireEmail(
      await this.tickets.findForUpdate(queueScope(scope), scope.ticketId, tx)
    );
  }

  private requireEmail(ticket: SupportTicket | null) {
    if (ticket?.customer?.channel !== "EMAIL") {
      throw new NotFoundException("Customer email conversation not found");
    }
    return ticket;
  }

  private expiredLease(reply: SupportEmailReplyRecord) {
    return (
      reply.status === "PENDING" &&
      Boolean(reply.leaseUntil && Date.parse(reply.leaseUntil) <= this.clock.now().getTime())
    );
  }

  private inRetryWindow(reply: SupportEmailReplyRecord) {
    return (
      !reply.firstAttemptAt ||
      this.clock.now().getTime() - Date.parse(reply.firstAttemptAt) < retryWindow
    );
  }

  private canRequeue(reply: SupportEmailReplyRecord) {
    const stalled =
      reply.status === "PENDING" &&
      !reply.firstAttemptAt &&
      !reply.activeLease &&
      this.clock.now().getTime() - Date.parse(reply.queuedAt ?? reply.approvedAt) >= stalledAfter;
    return (
      !reply.providerId &&
      this.inRetryWindow(reply) &&
      (stalled ||
        this.expiredLease(reply) ||
        reply.reason === "PAUSED" ||
        reply.reason === "ACK_UNKNOWN")
    );
  }

  private async canReplacePausedApproval(
    scope: ReplyScope,
    reply: SupportEmailReplyRecord,
    userId: string,
    tx?: TransactionContext
  ) {
    return (
      reply.status === "PENDING" &&
      reply.reason === "PAUSED" &&
      !reply.firstAttemptAt &&
      !reply.activeLease &&
      !reply.providerId &&
      reply.approvedBy !== userId &&
      !(await this.access.canReview(scope, reply.approvedBy, tx))
    );
  }

  private canLookup(reply: SupportEmailReplyRecord) {
    // The retrieve endpoint reports an aggregate most recent event, which may belong to a CC.
    return (
      this.provider.lookupEnabled !== false &&
      Boolean(reply.providerId) &&
      !reply.cc?.length &&
      (reply.status === "ACCEPTED" || reply.status === "UNCERTAIN")
    );
  }

  private canAcknowledgeUncertainty(reply: SupportEmailReplyRecord) {
    return (
      !reply.uncertaintyAcknowledgedAt &&
      !this.inRetryWindow(reply) &&
      (reply.status === "ACCEPTED" || reply.status === "UNCERTAIN" || this.expiredLease(reply))
    );
  }

  private enqueue(scope: ReplyScope, reply: SupportEmailReplyRecord, tx: TransactionContext) {
    return this.outbox.enqueue(
      {
        tenantId: scope.tenantId,
        eventType: SUPPORT_EMAIL_REPLY_REQUESTED,
        payload: {
          workspaceId: scope.workspaceId,
          ticketId: scope.ticketId,
          replyId: reply.id,
          generation: reply.generation,
        },
        dispatch: "outbox-only",
      },
      tx
    );
  }

  private auditReply(
    scope: ReplyScope,
    reply: SupportEmailReplyRecord,
    action: string,
    tx: TransactionContext,
    userId = "system"
  ) {
    return this.audit.log(
      {
        tenantId: scope.tenantId,
        userId,
        action: `helpdesk.customer-email.reply.${action}`,
        entityType: "CustomerSupportEmailReply",
        entityId: reply.id,
        metadata: {
          workspaceId: scope.workspaceId,
          ticketId: scope.ticketId,
          ...(action === "approved" ? { cc: reply.cc ?? [] } : {}),
        },
      },
      tx
    );
  }
}
