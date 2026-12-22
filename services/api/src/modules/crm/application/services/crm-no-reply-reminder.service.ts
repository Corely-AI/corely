import { Inject, Injectable } from "@nestjs/common";
import {
  CrmNoReplyReminderEvent,
  type CrmNoReplyReminderJob,
  type CrmNoReplyScanContinuation,
  type NotificationIntentPayload,
} from "@corely/contracts";
import {
  OUTBOX_PORT,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  UNIT_OF_WORK,
  ForbiddenError,
  ValidationError,
  type OutboxPort,
  type TransactionalIdempotencyPort,
  type TransactionContext,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import {
  CRM_EMAIL_PERMISSION_REPOSITORY,
  CRM_SUPPRESSION_REPOSITORY,
  type CrmEmailPermissionRepositoryPort,
  type CrmSuppressionRepositoryPort,
  type CrmWorkspaceScope,
} from "../ports/crm-audience.port";
import { LEAD_REPO_PORT, type LeadRepoPort } from "../ports/lead-repository.port";
import {
  CRM_NO_REPLY_REMINDER_PORT,
  type CrmNoReplyCancellation,
  type CrmNoReplyMailboxRefresh,
  type CrmNoReplyReminder,
  type CrmNoReplyReminderPort,
} from "../ports/crm-no-reply-reminder.port";
import { CrmJobAccessService } from "./crm-job-access.service";

const hourMs = 60 * 60 * 1000;
const refreshRetryMs = 5 * 60 * 1000;
const refreshContinuationMs = 5_000;

type ScheduleRequest = {
  leadId: string;
  messageId: string;
  activityId: string;
  partyId: string | null;
  recipient: string;
  sentAt: Date;
  intervalHours: number;
};

@Injectable()
export class CrmNoReplyReminderService {
  constructor(
    @Inject(CRM_NO_REPLY_REMINDER_PORT) private readonly reminders: CrmNoReplyReminderPort,
    @Inject(LEAD_REPO_PORT) private readonly leads: LeadRepoPort,
    @Inject(CRM_SUPPRESSION_REPOSITORY) private readonly suppressions: CrmSuppressionRepositoryPort,
    @Inject(CRM_EMAIL_PERMISSION_REPOSITORY)
    private readonly permissions: CrmEmailPermissionRepositoryPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT)
    private readonly jobs: TransactionalIdempotencyPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    private readonly access: CrmJobAccessService
  ) {}

  async assertCanSchedule(ctx: UseCaseContext, leadId: string, tx: TransactionContext) {
    const lead = await this.leads.findById(ctx.tenantId, leadId, tx);
    if (!lead || lead.status === "CONVERTED" || lead.status === "DISQUALIFIED") {
      throw new ValidationError("No-reply reminders require an open lead");
    }
    if (!ctx.userId || (lead.ownerUserId && lead.ownerUserId !== ctx.userId)) {
      throw new ForbiddenError("Only the lead owner can schedule a no-reply reminder");
    }
  }

  private async eligible(reminder: CrmNoReplyReminder, tx: TransactionContext) {
    const { tenantId, workspaceId, leadId, recipient, partyId, ownerUserId, sentAt } = reminder;
    const lead = await this.leads.findById(tenantId, leadId, tx);
    if (
      !lead ||
      lead.status === "CONVERTED" ||
      lead.status === "DISQUALIFIED" ||
      (lead.ownerUserId && lead.ownerUserId !== ownerUserId) ||
      (lead.lastRepliedAt && lead.lastRepliedAt >= sentAt)
    ) {
      return false;
    }
    if (
      (await this.suppressions.suppressedAmong({ tenantId, workspaceId }, [recipient], tx)).size
    ) {
      return false;
    }
    if (partyId && (await this.permissions.get(tenantId, partyId, tx))?.basis === "NONE") {
      return false;
    }
    try {
      await this.access.assert(
        { tenantId, workspaceId, userId: ownerUserId },
        ["crm.deals.read"],
        tx
      );
      return true;
    } catch (error) {
      if (!(error instanceof ForbiddenError)) {
        throw error;
      }
      return false;
    }
  }

  async schedule(
    scope: CrmWorkspaceScope,
    ownerUserId: string,
    request: ScheduleRequest,
    tx: TransactionContext
  ) {
    const { leadId, messageId, activityId, partyId, recipient, sentAt, intervalHours } = request;
    await this.reminders.lock(scope.tenantId, tx);
    const current = await this.reminders.find(scope, leadId, tx);
    if (current && (current.messageId === messageId || current.sentAt >= sentAt)) {
      return;
    }
    const dueAt = new Date(sentAt.getTime() + intervalHours * hourMs);
    const reminder: CrmNoReplyReminder = {
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      leadId,
      messageId,
      activityId,
      partyId,
      recipient: recipient.toLowerCase(),
      ownerUserId,
      sentAt,
      dueAt,
      status: "PENDING",
      cancelReason: null,
    };
    if (!(await this.eligible(reminder, tx))) {
      return;
    }
    if (current?.status === "SENT") {
      await this.reminders.preserveCompletedScan(current, tx);
    }
    await this.reminders.save(reminder, tx);
    await this.enqueue(
      scope.tenantId,
      { workspaceId: scope.workspaceId, leadId, messageId },
      dueAt,
      tx
    );
  }

  private async enqueue(
    tenantId: string,
    job: CrmNoReplyReminderJob,
    availableAt: Date,
    tx: TransactionContext
  ) {
    await this.outbox.enqueue(
      {
        tenantId,
        eventType: CrmNoReplyReminderEvent,
        availableAt,
        payload: job,
      },
      tx
    );
  }

  async cancel(tenantId: string, match: CrmNoReplyCancellation, tx: TransactionContext) {
    await this.reminders.lock(tenantId, tx);
    await this.reminders.cancelPending(tenantId, match, tx);
  }

  async deliver(
    tenantId: string,
    jobId: string,
    job: CrmNoReplyReminderJob,
    refreshMailbox: (
      reminder: CrmNoReplyReminder,
      continuation?: CrmNoReplyScanContinuation
    ) => Promise<CrmNoReplyMailboxRefresh>,
    publish: (notification: NotificationIntentPayload, tx: TransactionContext) => Promise<void>
  ) {
    const { workspaceId, leadId, messageId, continuation } = job;
    const scope = { tenantId, workspaceId };
    const pending = await this.uow.withinTransaction(async (tx) => {
      await this.reminders.lock(tenantId, tx);
      const current = await this.reminders.find(scope, leadId, tx);
      if (!current || current.status !== "PENDING" || current.messageId !== messageId) {
        return null;
      }
      if (current.dueAt > this.clock.now()) {
        throw new Error("No-reply reminder is not due yet");
      }
      if (!(await this.eligible(current, tx))) {
        await this.reminders.save(
          { ...current, status: "CANCELED", cancelReason: "INELIGIBLE" },
          tx
        );
        return null;
      }
      return current;
    });
    if (!pending) {
      return;
    }
    // Sync can cancel the reminder and therefore must run without the reminder lock.
    const refresh = await refreshMailbox(pending, continuation);
    // The job's idempotency record and any successor commit together.
    await this.jobs.runTransactional(
      JSON.stringify([CrmNoReplyReminderEvent, tenantId, jobId]),
      async (tx) => {
        await this.reminders.lock(tenantId, tx);
        const current = await this.reminders.find(scope, leadId, tx);
        if (!current || current.status !== "PENDING" || current.messageId !== messageId) {
          return null;
        }
        const now = this.clock.now();
        if (current.dueAt > now) {
          throw new Error("No-reply reminder is not due yet");
        }
        if (!(await this.eligible(current, tx))) {
          await this.reminders.save(
            { ...current, status: "CANCELED", cancelReason: "INELIGIBLE" },
            tx
          );
          return null;
        }
        if (refresh.status !== "complete") {
          const delay = refresh.status === "continue" ? refreshContinuationMs : refreshRetryMs;
          await this.enqueue(
            tenantId,
            { workspaceId, leadId, messageId, continuation: refresh.continuation },
            new Date(now.getTime() + delay),
            tx
          );
          return null;
        }
        await publish(
          {
            ...scope,
            recipientUserIds: [current.ownerUserId],
            type: "crm.mail.no_reply_reminder",
            severity: "info",
            title: "Lead outreach is awaiting a reply",
            resource: {
              module: "crm",
              entityType: "lead",
              entityId: leadId,
              url: `/crm/leads/${encodeURIComponent(leadId)}`,
            },
            dedupeKey: `crm.no-reply:${messageId}`,
            createdAt: now.toISOString(),
          },
          tx
        );
        if (refresh.scanCompleted) {
          await this.reminders.preserveCompletedScan(current, tx);
        }
        await this.reminders.save({ ...current, status: "SENT" }, tx);
        return null;
      }
    );
  }
}
