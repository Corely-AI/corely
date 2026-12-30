import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  CustomerSupportDigestEvent,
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
export type CustomerDigestSchedule = z.infer<typeof schema>;
export const CUSTOMER_NOTICE_STATE = Symbol("CUSTOMER_NOTICE_STATE");
export interface CustomerNoticeState {
  lock(scope: SupportScope, tx: TransactionContext): Promise<void>;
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
const scheduleKey = ({ tenantId, workspaceId }: SupportScope) => ({
  tenantId,
  moduleId: "issues",
  scope: `workspace:${workspaceId}:helpdesk`,
  key: "customer-digest-schedule",
});
const lastDigestKey = (scope: SupportScope) => ({
  ...scheduleKey(scope),
  key: "customer-digest-last-delivered",
});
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

  async didRecentlyDeliver(scope: SupportScope, now: Date, tx: TransactionContext) {
    const row = await this.kv.get(lastDigestKey(scope), tx);
    const parsed = z.object({ at: z.string().datetime() }).safeParse(row?.value);
    return parsed.success && now.getTime() - Date.parse(parsed.data.at) < 20 * 60 * 60_000;
  }

  async recordDelivery(scope: SupportScope, now: Date, tx: TransactionContext) {
    await this.kv.set({ ...lastDigestKey(scope), value: { at: now.toISOString() } }, tx);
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
}
