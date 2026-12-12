import { Logger } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import type { EnvService } from "@corely/config";
import type { OutboxRepository } from "@corely/data";
import { TimeEventTypeSchema, type TimeEvent, type TimeEventType } from "@corely/contracts";
import { OutboxPollerService } from "../outbox/outbox-poller.service";
import { createTimeEventHandlers } from "./time-recorded.handler";

const period = {
  workspaceId: "workspace",
  staffId: "staff",
  month: "2026-11",
  status: "approved" as const,
  periodVersion: 1,
  approvalVersion: 1,
};
const payloads: { [T in TimeEventType]: TimeEvent<T>["payload"] } = {
  "time.correction.decided": {
    workspaceId: "workspace",
    correctionId: "correction",
    staffId: "staff",
    recordId: null,
    kind: "add",
    status: "approved",
    version: 2,
    basedOnRevision: null,
    decidedAt: "2026-11-20T12:00:00.000Z",
  },
  "time.export.created": {
    workspaceId: "workspace",
    batchId: "batch",
    month: "2026-11",
    schemaVersion: 1,
    offset: true,
    snapshotIds: ["staff:2026-11:v1"],
    staffCount: 1,
    lineCount: 1,
    periodLines: 0,
    adjustmentLines: 1,
    workedSeconds: -3600,
    breakSeconds: 0,
  },
  "time.period.approved": {
    ...period,
    snapshotId: "staff:2026-11:v1",
    snapshotHash: "a".repeat(64),
    workedSeconds: 3600,
    breakSeconds: 0,
    acknowledgedWarnings: 0,
  },
  "time.period.returned": { ...period, status: "returned", approvalVersion: null },
  "time.period.reopened": {
    ...period,
    status: "changedAfterApproval",
    periodVersion: 2,
    reasonCode: "sourceChanged",
    snapshotId: "staff:2026-11:v1",
  },
  "time.records.synced": {
    workspaceId: "workspace",
    provider: "clockify",
    connectionId: "connection",
    status: "partial",
    error: "rate_limited",
    windowFrom: "2026-11-01T00:00:00.000Z",
    windowTo: "2026-12-01T00:00:00.000Z",
    usersRead: 1,
    created: 1,
    revised: 0,
    removed: 0,
    restored: 0,
  },
};

describe("Working-time facts in the outbox", () => {
  it("acknowledges every emitted Time event instead of failing the queue", async () => {
    const events = TimeEventTypeSchema.options.map((eventType) => ({
      id: eventType,
      tenantId: "tenant",
      eventType,
      payload: payloads[eventType],
    }));
    const repo = {
      getQueueStats: vi.fn(async () => ({
        duePendingCount: events.length,
        oldestDuePendingAgeMs: 0,
      })),
      claimPending: vi.fn().mockResolvedValueOnce(events).mockResolvedValue([]),
      markSent: vi.fn(async () => true),
      extendLease: vi.fn(async () => true),
      markFailed: vi.fn(async () => ({ outcome: "failed" as const, attempts: 1 })),
    };
    const env = {
      OUTBOX_BATCH_SIZE: 50,
      OUTBOX_CONCURRENCY: 2,
      OUTBOX_LEASE_DURATION_MS: 30_000,
      OUTBOX_LEASE_HEARTBEAT_MS: 10_000,
      OUTBOX_MAX_ATTEMPTS: 3,
      OUTBOX_RETRY_BASE_MS: 100,
      OUTBOX_RETRY_MAX_MS: 1000,
      OUTBOX_RETRY_JITTER_MS: 0,
      PDF_RENDER_CONCURRENCY: 1,
    } as EnvService;
    const result = await new OutboxPollerService(
      repo as unknown as OutboxRepository,
      env,
      createTimeEventHandlers()
    ).run({
      runId: "time-events",
      startedAt: new Date(),
      budgets: { perRunnerMaxMs: 3000, perRunnerMaxItems: 50, overallMaxMs: 3000 },
      logger: new Logger("TimeEventTest"),
    });
    expect(result).toMatchObject({ processedCount: events.length, errorCount: 0 });
    expect(repo.markSent).toHaveBeenCalledTimes(events.length);
    expect(repo.markFailed).not.toHaveBeenCalled();
  });

  it("rejects facts without a tenant, of another type or with unexpected data", async () => {
    const handlers = new Map(createTimeEventHandlers().map((item) => [item.eventType, item]));
    for (const eventType of TimeEventTypeSchema.options) {
      const handle = handlers.get(eventType)!.handle;
      const event = { id: "event", tenantId: "tenant", eventType, payload: payloads[eventType] };
      await expect(handle(event)).resolves.toBeUndefined();
      for (const broken of [
        { ...event, tenantId: "" },
        { ...event, eventType: "time.unknown" },
        { ...event, payload: { ...event.payload, note: "must not be here" } },
        { ...event, payload: { ...event.payload, workspaceId: undefined } },
      ]) {
        await expect(handle(broken)).rejects.toMatchObject({ permanent: true });
      }
    }
  });
});
