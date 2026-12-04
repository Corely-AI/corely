import { describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import {
  createCrmExportRecordedHandlers,
  CrmExportRequestedHandler,
  CrmExportExpirationHandler,
  CrmExportCleanupHandler,
} from "./crm-export.handlers";
import type { CrmExportRunnerService, CrmExportService } from "../../../../crm/public";
describe("CRM export outbox handlers", () => {
  it("registers and validates every recorded lifecycle fact without external side effects", async () => {
    const handlers = createCrmExportRecordedHandlers();
    expect(handlers.map((h) => h.eventType)).toEqual(
      ["created", "retried", "completed", "canceled", "blocked", "expired", "downloaded"].map(
        (action) => "crm.export." + action
      )
    );
    const payload = {
      workspaceId: "workspace",
      jobId: randomUUID(),
      version: 1,
      object: "DEALS",
      rowCount: null,
      byteCount: null,
      reason: null,
    };
    for (const handler of handlers) {
      await expect(
        handler.handle({ id: "event", tenantId: "tenant", eventType: handler.eventType, payload })
      ).resolves.toBeUndefined();
      await expect(
        handler.handle({
          id: "event",
          tenantId: "tenant",
          eventType: handler.eventType,
          payload: { ...payload, privateRows: [] },
        })
      ).rejects.toMatchObject({ permanent: true });
    }
  });
  it("dispatches only validated work and rejects malformed deliveries permanently", async () => {
    const run = vi.fn(),
      expire = vi.fn(),
      cleanup = vi.fn();
    const runner = { run } as unknown as CrmExportRunnerService;
    const exports = { expire, cleanup } as unknown as CrmExportService;
    const handlers = [
      new CrmExportRequestedHandler(runner),
      new CrmExportExpirationHandler(exports),
      new CrmExportCleanupHandler(exports),
    ];
    const jobId = randomUUID();
    for (const handler of handlers) {
      const payload = {
        workspaceId: "workspace",
        jobId,
        ...(handler.eventType.endsWith("requested") ? { version: 1 } : {}),
      };
      await handler.handle({
        id: "event",
        tenantId: "tenant",
        eventType: handler.eventType,
        payload,
      });
      await expect(
        handler.handle({ id: "event", tenantId: "", eventType: handler.eventType, payload })
      ).rejects.toMatchObject({ permanent: true });
    }
    expect(run).toHaveBeenCalledWith("tenant", { workspaceId: "workspace", jobId, version: 1 });
    expect(expire).toHaveBeenCalledWith("tenant", "workspace", jobId);
    expect(cleanup).toHaveBeenCalledWith("tenant", "workspace", jobId);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
