import { Logger } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import type { EnvService } from "@corely/config";
import type { OutboxRepository } from "@corely/data";
import { ExpenseClaimEventTypeSchema, ExpenseClaimExportCreatedEventType } from "@corely/contracts";
import { OutboxPollerService } from "../outbox/outbox-poller.service";
import { createExpenseClaimEventHandlers } from "./expense-claim-recorded.handler";

const payload = {
  claimId: "35f708b5-cbda-4bc1-bcee-51506c9e6018",
  workspaceId: "workspace",
  version: 2,
};
const exportPayload = {
  workspaceId: "workspace",
  batchId: "35f708b5-cbda-4bc1-bcee-51506c9e6019",
  number: 1,
  lineCount: 3,
  claimCount: 2,
};
const payloadOf = (eventType: string) =>
  eventType === ExpenseClaimExportCreatedEventType ? exportPayload : payload;

describe("Expense claim facts in the outbox", () => {
  it("acknowledges every emitted claim fact instead of failing the queue", async () => {
    const events = [...ExpenseClaimEventTypeSchema.options, ExpenseClaimExportCreatedEventType].map(
      (eventType) => ({
        id: eventType,
        tenantId: "tenant",
        eventType,
        payload: payloadOf(eventType),
      })
    );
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
      createExpenseClaimEventHandlers()
    ).run({
      runId: "expense-claims",
      startedAt: new Date(),
      budgets: { perRunnerMaxMs: 3000, perRunnerMaxItems: 50, overallMaxMs: 3000 },
      logger: new Logger("ExpenseClaimEventTest"),
    });
    expect(result).toMatchObject({ processedCount: events.length, errorCount: 0 });
    expect(repo.markSent).toHaveBeenCalledTimes(events.length);
    expect(repo.markFailed).not.toHaveBeenCalled();
  });

  it("rejects facts without a tenant, of another type or with unexpected data", async () => {
    for (const handler of createExpenseClaimEventHandlers()) {
      const { eventType } = handler;
      const valid = payloadOf(eventType);
      const event = { id: "event", tenantId: "tenant", eventType, payload: valid };
      await expect(handler.handle(event)).resolves.toBeUndefined();
      for (const broken of [
        { ...event, tenantId: "" },
        { ...event, eventType: "expenses.claim.unknown" },
        { ...event, payload: { ...valid, merchant: "must not be here" } },
      ]) {
        await expect(handler.handle(broken)).rejects.toMatchObject({ permanent: true });
      }
    }
  });
});
