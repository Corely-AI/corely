import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  CustomerSupportDigestEvent,
  CustomerSupportNoticeBackfillEvent,
  CustomerSupportNoticeRefreshEvent,
  type CustomerSupportNotificationSettings,
} from "@corely/contracts";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import {
  OUTBOX_PORT,
  type ClockPort,
  type OutboxPort,
  type TransactionContext,
} from "@corely/kernel";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { z } from "zod";
import { CLOCK_PORT_TOKEN } from "../../../../shared/ports/clock.port";
import { PublishNotificationUseCase } from "../../../notifications/public/publish-notification";
import type { SupportScope } from "../ports/support-ticket-repository.port";

const schema = z.object({ id: z.string().uuid(), dueAt: z.string().datetime() });
const backfillSchema = z.object({
  id: z.string().uuid(),
  after: z.string().min(1).max(160).nullable(),
});
export const customerNoticeBackfillPayload = backfillSchema.extend({
  workspaceId: z.string().min(1),
});
const backfillBatchSize = 25;
const assignmentSchema = z.object({ id: z.string().uuid(), assignedAt: z.string().datetime() });
export type CustomerDigestSchedule = z.infer<typeof schema>;
export const CUSTOMER_NOTICE_STATE = Symbol("CUSTOMER_NOTICE_STATE");
export interface CustomerNoticeState {
  lock(scope: SupportScope, tx: TransactionContext): Promise<void>;
  responseCandidates(
    scope: SupportScope,
    after: string | null,
    now: Date,
    limit: number,
    tx: TransactionContext
  ): Promise<string[]>;
  openWork(
    scope: SupportScope,
    tx?: TransactionContext
  ): Promise<
    Array<{
      id: string;
      status: string;
      version: number;
      supportResponseDueAt: Date | null;
      supportRespondedAt: Date | null;
    }>
  >;
}
const scheduleKey = (scope: SupportScope) => ({
  ...currentNoticeScope(scope),
  key: "customer-digest-schedule",
});
const lastDigestKey = (scope: SupportScope) => ({
  ...scheduleKey(scope),
  key: "customer-digest-last-delivered",
});
const backfillKey = (scope: SupportScope) => ({
  ...scheduleKey(scope),
  key: "customer-notice-backfill",
});
const responseEpochKey = (scope: SupportScope) => ({
  ...scheduleKey(scope),
  key: "customer-response-epoch",
});
const reviewerAssignments = (scope: SupportScope) => ({
  ...currentNoticeScope(scope),
  scope: `workspace:${scope.workspaceId}:helpdesk:response-reviewers`,
});

function currentNoticeScope({ tenantId, workspaceId }: SupportScope) {
  return { tenantId, moduleId: "issues", scope: `workspace:${workspaceId}:helpdesk` };
}
export const digestDay = (instant: Date, timeZone: string) =>
  formatInTimeZone(instant, timeZone, "yyyy-MM-dd");

export function nextCustomerDigest(
  now: Date,
  { digestTime, timeZone }: CustomerSupportNotificationSettings
) {
  const day = digestDay(now, timeZone);
  const next = new Date(`${day}T12:00:00Z`);
  const wallInstant = (target: string) => {
    const local = `${target}T${digestTime}:00`;
    const instant = fromZonedTime(local, timeZone);
    if (formatInTimeZone(instant, timeZone, "yyyy-MM-dd HH:mm") >= `${target} ${digestTime}`) {
      return instant;
    }
    // On a skipped clock hour, send at the next valid minute after the intended wall time.
    const limit = instant.getTime() + 180 * 60_000;
    for (let cursor = instant.getTime(); cursor <= limit; cursor += 60_000) {
      if (
        formatInTimeZone(new Date(cursor), timeZone, "yyyy-MM-dd HH:mm") >=
        `${target} ${digestTime}`
      ) {
        return new Date(cursor);
      }
    }
    return instant;
  };
  const today = wallInstant(day);
  if (today > now) {
    return today;
  }
  next.setUTCDate(next.getUTCDate() + 1);
  return wallInstant(next.toISOString().slice(0, 10));
}

@Injectable()
export class CustomerSupportNoticeSchedule {
  constructor(
    @Inject(CUSTOMER_NOTICE_STATE) private readonly state: CustomerNoticeState,
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    private readonly notifications: PublishNotificationUseCase
  ) {}

  lock(scope: SupportScope, tx: TransactionContext) {
    return this.state.lock(scope, tx);
  }

  async current(scope: SupportScope, tx: TransactionContext) {
    const row = await this.kv.get(scheduleKey(scope), tx);
    const parsed = schema.safeParse(row?.value);
    return parsed.success ? parsed.data : null;
  }

  async didDeliverOnDay(
    scope: SupportScope,
    day: string,
    timeZone: string,
    tx: TransactionContext
  ) {
    const row = await this.kv.get(lastDigestKey(scope), tx);
    const parsed = z.object({ at: z.string().datetime() }).safeParse(row?.value);
    return parsed.success && digestDay(new Date(parsed.data.at), timeZone) === day;
  }

  async recordDelivery(scope: SupportScope, now: Date, tx: TransactionContext) {
    await this.kv.set({ ...lastDigestKey(scope), value: { at: now.toISOString() } }, tx);
  }

  async responseEpoch(scope: SupportScope, tx: TransactionContext) {
    const row = await this.kv.get(responseEpochKey(scope), tx);
    return z.string().uuid().optional().parse(row?.value);
  }

  async beginBackfill(
    scope: SupportScope,
    resumed: boolean,
    addedReviewers: string[],
    tx: TransactionContext
  ) {
    const id = randomUUID();
    if (resumed) {
      await this.kv.set({ ...responseEpochKey(scope), value: id }, tx);
    }
    const assignedAt = this.clock.now().toISOString();
    for (const key of addedReviewers) {
      await this.kv.set({ ...reviewerAssignments(scope), key, value: { id, assignedAt } }, tx);
    }
    await this.queueBackfill(scope, { id, after: null }, tx);
  }

  async claimReviewerRestores(
    scope: SupportScope,
    ticketId: string,
    userIds: string[],
    tx: TransactionContext
  ) {
    const assignments = await this.kv.list({ ...reviewerAssignments(scope), keys: userIds }, tx);
    if (!assignments.length) {
      return [];
    }
    const key = { ...currentNoticeScope(scope), key: `response-restored:${ticketId}` };
    const row = await this.kv.get(key, tx);
    const previous = z.record(z.string(), z.string().uuid()).parse(row?.value ?? {});
    const restored: Record<string, string> = {};
    const changed: { userId: string; assignedAt: Date }[] = [];
    for (const { key: userId, value } of assignments) {
      const { id, assignedAt } = assignmentSchema.parse(value);
      restored[userId] = id;
      if (previous[userId] !== id) {
        changed.push({ userId, assignedAt: new Date(assignedAt) });
      }
    }
    if (changed.length) {
      await this.kv.set({ ...key, value: restored }, tx);
    }
    return changed;
  }

  async backfill(scope: SupportScope, job: z.infer<typeof backfillSchema>, tx: TransactionContext) {
    const row = await this.kv.get(backfillKey(scope), tx);
    const current = backfillSchema.safeParse(row?.value);
    if (!current.success || current.data.id !== job.id || current.data.after !== job.after) {
      return;
    }
    const candidates = await this.state.responseCandidates(
      scope,
      job.after,
      this.clock.now(),
      backfillBatchSize + 1,
      tx
    );
    const batch = candidates.slice(0, backfillBatchSize);
    for (const ticketId of batch) {
      await this.outbox.enqueue(
        {
          tenantId: scope.tenantId,
          eventType: CustomerSupportNoticeRefreshEvent,
          payload: { workspaceId: scope.workspaceId, ticketId, restoreReviewers: true },
          dispatch: "outbox-only",
        },
        tx
      );
    }
    if (candidates.length > backfillBatchSize) {
      await this.queueBackfill(scope, { id: job.id, after: batch[backfillBatchSize - 1] }, tx);
    } else {
      await this.kv.set({ ...backfillKey(scope), value: { complete: true } }, tx);
    }
  }

  async retireRevoked(scope: SupportScope, keepUserIds: string[], tx: TransactionContext) {
    await this.notifications.retireSuperseded(
      {
        ...scope,
        dedupePrefix: "helpdesk-customer-notice:",
        keepUserIds,
        markedAt: this.clock.now(),
      },
      tx
    );
  }

  async configure(
    scope: SupportScope,
    settings: CustomerSupportNotificationSettings | undefined,
    tx: TransactionContext
  ) {
    if (!settings?.enabled) {
      await this.kv.set({ ...scheduleKey(scope), value: { paused: true } }, tx);
      await this.notifications.retireSuperseded(
        { ...scope, dedupePrefix: "helpdesk-customer-notice:", markedAt: this.clock.now() },
        tx
      );
      return;
    }
    const dueAt = nextCustomerDigest(this.clock.now(), settings);
    await this.start(scope, dueAt, tx);
  }

  private async start(scope: SupportScope, dueAt: Date, tx: TransactionContext) {
    const run = { id: randomUUID(), dueAt: dueAt.toISOString() };
    await this.kv.set({ ...scheduleKey(scope), value: run }, tx);
    await this.outbox.enqueue(
      {
        tenantId: scope.tenantId,
        eventType: CustomerSupportDigestEvent,
        payload: { workspaceId: scope.workspaceId, ...run },
        availableAt: dueAt,
        dispatch: "outbox-only",
      },
      tx
    );
  }

  private async queueBackfill(
    scope: SupportScope,
    job: z.infer<typeof backfillSchema>,
    tx: TransactionContext
  ) {
    await this.kv.set({ ...backfillKey(scope), value: job }, tx);
    await this.outbox.enqueue(
      {
        tenantId: scope.tenantId,
        eventType: CustomerSupportNoticeBackfillEvent,
        payload: { workspaceId: scope.workspaceId, ...job },
        dispatch: "outbox-only",
      },
      tx
    );
  }
}
