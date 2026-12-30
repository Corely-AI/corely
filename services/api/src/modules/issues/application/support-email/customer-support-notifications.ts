import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { CustomerSupportReviewChangedSchema } from "@corely/contracts";
import {
  UNIT_OF_WORK,
  type ClockPort,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { z } from "zod";
import { formatInTimeZone } from "date-fns-tz";
import { PublishNotificationUseCase } from "../../../notifications/public/publish-notification";
import { CLOCK_PORT_TOKEN } from "../../../../shared/ports/clock.port";
import { isSupportTicketOpen } from "../../domain/support-ticket.rules";
import {
  SUPPORT_TICKET_REPOSITORY,
  type SupportScope,
  type SupportTicketRepositoryPort,
} from "../ports/support-ticket-repository.port";
import { CustomerSupportAccessService } from "../support/customer-support-access.service";
import {
  CUSTOMER_NOTICE_STATE,
  CustomerSupportNoticeSchedule,
  customerNoticeBackfillPayload,
  digestDay,
  type CustomerNoticeState,
} from "../support/customer-support-notice-schedule";
import { CustomerSupportReviews } from "./customer-support-reviews";

const namespace = "helpdesk-customer-notice:";
const scheduleInput = z.object({
  workspaceId: z.string().min(1),
  id: z.string().uuid(),
  dueAt: z.string().datetime(),
});
const noticeInput = z.object({
  workspaceId: z.string().min(1),
  ticketId: z.string().min(1).max(160),
  restoreReviewers: z.literal(true).optional(),
});
const syntheticSeverity = { review: "info", response: "warning", digest: "info" } as const;
const supportScope = (tenantId: string, workspaceId: string) => ({
  tenantId,
  workspaceId,
  kind: "CUSTOMER" as const,
});

@Injectable()
export class CustomerSupportNotifications {
  constructor(
    private readonly access: CustomerSupportAccessService,
    private readonly schedule: CustomerSupportNoticeSchedule,
    private readonly reviews: CustomerSupportReviews,
    private readonly notifications: PublishNotificationUseCase,
    @Inject(SUPPORT_TICKET_REPOSITORY) private readonly tickets: SupportTicketRepositoryPort,
    @Inject(CUSTOMER_NOTICE_STATE) private readonly store: CustomerNoticeState,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  async changed(tenantId: string, raw: unknown) {
    const { workspaceId, ticketId, reviewRevision } = CustomerSupportReviewChangedSchema.parse(raw);
    await this.refreshTicket(tenantId, { workspaceId, ticketId }, reviewRevision);
  }

  async refreshTicket(tenantId: string, raw: unknown, reviewRevision?: number) {
    const { workspaceId, ticketId, restoreReviewers } = noticeInput.parse(raw);
    const scope = supportScope(tenantId, workspaceId);
    await this.uow.withinTransaction(async (tx) => {
      await this.schedule.lock(scope, tx);
      const ticket = await this.tickets.findForUpdate(scope, ticketId, tx);
      const now = this.clock.now();
      const settings = await this.access.readSettings(scope, tx);
      const active = Boolean(
        settings.notifications?.enabled && (await this.access.isEnabled(scope, tx))
      );
      const eligible = active ? await this.access.eligibleReviewers(scope, tx) : [];
      const open = ticket && isSupportTicketOpen(ticket.status);
      const review = open
        ? await this.reviews.pendingNotice(scope, ticketId, ticket.version, tx)
        : null;
      const reviewPrefix = `${namespace}review:${ticketId}:`;
      const keepKey = review ? reviewPrefix + review.proposalRevision : undefined;
      await this.retire(scope, reviewPrefix, eligible, now, tx, keepKey);
      if (eligible.length && keepKey && review && review.proposalRevision === reviewRevision) {
        await this.publish(
          scope,
          "review",
          ticketId,
          eligible,
          keepKey,
          review.state === "AWAITING_REVIEW"
            ? "A support reply is ready for review"
            : "A support conversation needs more investigation",
          now,
          tx,
          undefined,
          review.proposalRevision
        );
      }

      const responsePrefix = `${namespace}response:${ticketId}:`;
      const overdue = Boolean(ticket?.responseDueAt && ticket.responseDueAt <= now);
      const urgent = ticket?.priority === "URGENT";
      const pendingResponse = open && !ticket.respondedAt && ticket.clockStartedAt;
      let responseKey: string | undefined;
      if (pendingResponse && (urgent || overdue)) {
        const epoch = await this.schedule.responseEpoch(scope, tx);
        const level = overdue ? "overdue" : "urgent";
        responseKey = `${responsePrefix}${pendingResponse.toISOString()}:${level}${epoch ? `:${epoch}` : ""}`;
      }
      await this.retire(scope, responsePrefix, eligible, now, tx, responseKey);
      if (eligible.length && responseKey) {
        await this.publish(
          scope,
          "response",
          ticketId,
          eligible,
          responseKey,
          overdue
            ? "A customer conversation is past its response target"
            : "An urgent support conversation needs attention",
          now,
          tx
        );
        if (restoreReviewers) {
          const reviewers = await this.schedule.claimReviewerRestores(
            scope,
            ticketId,
            eligible,
            tx
          );
          if (reviewers.length) {
            await this.notifications.restoreRecipients(
              { ...scope, dedupeKey: responseKey, reviewers },
              tx
            );
          }
        }
      }
    });
  }

  async backfill(tenantId: string, raw: unknown) {
    const { workspaceId, ...job } = customerNoticeBackfillPayload.parse(raw);
    const scope = supportScope(tenantId, workspaceId);
    await this.uow.withinTransaction(async (tx) => {
      await this.schedule.lock(scope, tx);
      const { notifications } = await this.access.readSettings(scope, tx);
      if (notifications?.enabled && (await this.access.isEnabled(scope, tx))) {
        await this.schedule.backfill(scope, job, tx);
      }
    });
  }

  async digest(tenantId: string, raw: unknown) {
    const { workspaceId, id, dueAt } = scheduleInput.parse(raw);
    const scope = supportScope(tenantId, workspaceId);
    await this.uow.withinTransaction(async (tx) => {
      await this.schedule.lock(scope, tx);
      const current = await this.schedule.current(scope, tx);
      const now = this.clock.now();
      if (current?.id !== id || current.dueAt !== dueAt || Date.parse(dueAt) > now.getTime()) {
        return;
      }
      const { enabled, notifications } = await this.access.readSettings(scope, tx);
      if (!enabled || !notifications?.enabled) {
        return;
      }
      if (
        !(await this.access.isEnabled(scope, tx)) ||
        formatInTimeZone(now, notifications.timeZone, "HH:mm") < notifications.digestTime
      ) {
        await this.schedule.configure(scope, notifications, tx);
        return;
      }
      const eligible = await this.access.eligibleReviewers(scope, tx);
      const day = digestDay(now, notifications.timeZone);
      const key = `${namespace}digest:${day}`;
      await this.retire(scope, `${namespace}digest:`, eligible, now, tx, key);
      await this.notifications.retireSuperseded(
        { ...scope, dedupePrefix: namespace, keepUserIds: eligible, markedAt: now },
        tx
      );
      if (
        eligible.length &&
        !(await this.schedule.didDeliverOnDay(scope, day, notifications.timeZone, tx))
      ) {
        const groups = await this.groups(scope, now, tx);
        const { newWork, ready, investigation, overdue } = groups;
        if (newWork.count || ready.count || investigation.count || overdue.count) {
          await this.publish(
            scope,
            "digest",
            "queue",
            eligible,
            key,
            "Customer support daily summary",
            now,
            tx,
            `New or reopened: ${newWork.count}. Ready drafts: ${ready.count}. Further investigation: ${investigation.count}. Overdue responses: ${overdue.count}.`
          );
          await this.schedule.recordDelivery(scope, now, tx);
        }
      }
      await this.schedule.configure(scope, notifications, tx);
    });
  }

  async landing(target: string, ctx: UseCaseContext) {
    const { scope, userId } = await this.access.requireOperator(ctx);
    if (!(await this.access.canReview(scope, userId))) {
      throw new ForbiddenException("Support reviewer access required");
    }
    if (target === "queue") {
      return { ticketId: null, groups: await this.groups(scope, this.clock.now()) };
    }
    const [kind, identifier, episode] = target.includes(":")
      ? target.split(":")
      : [undefined, target];
    const ticket = identifier ? await this.tickets.find(scope, identifier) : null;
    if (!ticket || !isSupportTicketOpen(ticket.status)) {
      throw new NotFoundException("This support notice is no longer current");
    }
    if (kind === "review") {
      const current = await this.reviews.pendingNotice(scope, ticket.id, ticket.version);
      if (!current || (episode !== undefined && String(current.proposalRevision) !== episode)) {
        throw new NotFoundException("This support review notice is no longer current");
      }
    }
    if (
      kind === "response" &&
      (ticket.respondedAt ||
        (ticket.priority !== "URGENT" &&
          (!ticket.responseDueAt || ticket.responseDueAt > this.clock.now())))
    ) {
      throw new NotFoundException("This response notice is no longer current");
    }
    return { ticketId: ticket.id };
  }

  private async groups(scope: SupportScope, now: Date, tx?: TransactionContext) {
    const work = await this.store.openWork(scope, tx);
    const groups = {
      newWork: [] as string[],
      ready: [] as string[],
      investigation: [] as string[],
      overdue: [] as string[],
    };
    for (let index = 0; index < work.length; index += 500) {
      const batch = work.slice(index, index + 500);
      const reviews = await this.reviews.stateFor(
        scope,
        batch.map(({ id }) => id),
        tx
      );
      for (const ticket of batch) {
        const state = reviews.get(ticket.id)?.state;
        const pending =
          state === "AWAITING_REVIEW" || state === "NEEDS_INVESTIGATION" || state === "RETURNED";
        const current =
          pending && (await this.reviews.isCurrent(scope, ticket.id, ticket.version, tx));
        if (ticket.status === "NEW" || ticket.status === "REOPENED") {
          groups.newWork.push(ticket.id);
        }
        if (current && state === "AWAITING_REVIEW") {
          groups.ready.push(ticket.id);
        }
        if (current && (state === "NEEDS_INVESTIGATION" || state === "RETURNED")) {
          groups.investigation.push(ticket.id);
        }
        if (
          !ticket.supportRespondedAt &&
          ticket.supportResponseDueAt &&
          ticket.supportResponseDueAt <= now
        ) {
          groups.overdue.push(ticket.id);
        }
      }
    }
    const summary = (ids: string[]) => ({ count: ids.length, ticketIds: ids.slice(0, 25) });
    return {
      newWork: summary(groups.newWork),
      ready: summary(groups.ready),
      investigation: summary(groups.investigation),
      overdue: summary(groups.overdue),
    };
  }

  private retire(
    scope: SupportScope,
    dedupePrefix: string,
    keepUserIds: string[],
    markedAt: Date,
    tx: TransactionContext,
    keepKey?: string
  ) {
    return this.notifications.retireSuperseded(
      { ...scope, dedupePrefix, markedAt, ...(keepKey ? { keepKey, keepUserIds } : {}) },
      tx
    );
  }

  private publish(
    scope: SupportScope,
    kind: keyof typeof syntheticSeverity,
    id: string,
    recipientUserIds: string[],
    dedupeKey: string,
    title: string,
    now: Date,
    tx: TransactionContext,
    body?: string,
    episode?: number
  ) {
    const target =
      kind === "digest" ? id : [kind, id, episode].filter((part) => part !== undefined).join(":");
    return this.notifications.execute(
      {
        ...scope,
        recipientUserIds,
        type: `helpdesk.customer.${kind}`,
        severity: syntheticSeverity[kind],
        title,
        body,
        dedupeKey,
        createdAt: now.toISOString(),
        resource: {
          module: "helpdesk",
          entityType: "customer-support-notice",
          entityId: id,
          url: `/support/customers/notices/${encodeURIComponent(target)}`,
        },
      },
      tx
    );
  }
}
