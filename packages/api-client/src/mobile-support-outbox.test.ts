import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import {
  createMobileSupportOutbox,
  type PendingMobileSupportMessage,
} from "./mobile-support-outbox";

it("replays the exact persisted command after a lost response and keeps remaining work", async () => {
  const first = { idempotencyKey: randomUUID(), body: "Synthetic question" };
  const second = { idempotencyKey: randomUUID(), body: "More details" };
  const threadId = "a".repeat(64);
  const now = "2026-12-30T12:00:00.000Z";
  const page = {
    thread: { id: threadId, version: 1, status: "OPEN" as const, createdAt: now, updatedAt: now },
    messages: [],
    nextAfter: null,
  };
  let saved: PendingMobileSupportMessage[] = [];
  const storage = {
    load: async () => structuredClone(saved),
    save: async (entries: PendingMobileSupportMessage[]) => {
      saved = structuredClone(entries);
    },
  };
  const start = vi.fn().mockRejectedValueOnce(new Error("Response lost")).mockResolvedValue(page);
  const followUp = vi.fn().mockResolvedValue(page);
  const queue = createMobileSupportOutbox({ start, followUp }, storage);
  await Promise.all([
    queue.enqueue({ threadId: null, input: first }),
    queue.enqueue({ threadId, input: second }),
  ]);
  await expect(
    queue.enqueue({ threadId: null, input: { ...first, body: "Different content" } })
  ).rejects.toThrow("different message");
  await expect(queue.flush()).rejects.toThrow("Response lost");
  expect(saved).toHaveLength(2);
  const restarted = createMobileSupportOutbox({ start, followUp }, storage);
  await expect(restarted.flush()).resolves.toEqual([page, page]);
  expect(start.mock.calls).toEqual([[first], [first]]);
  expect(followUp.mock.calls).toEqual([[threadId, second]]);
  expect(saved).toEqual([]);
});

it("sends the scoped bearer and page cursor without cookies or redirects", async () => {
  const { createMobileSupportClient } = await import("./mobile-support");
  const transport = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    Response.json({ threads: [], nextAfter: null })
  );
  vi.stubGlobal("fetch", transport);
  try {
    const client = createMobileSupportClient({
      apiOrigin: "https://fixture.example.invalid/",
      integrationId: "synthetic",
      accessToken: async () => "synthetic-request-token",
    });
    await expect(client.list({ after: 3, limit: 5 })).resolves.toEqual({
      threads: [],
      nextAfter: null,
    });
    expect(transport).toHaveBeenCalledWith(
      "https://fixture.example.invalid/public/support-mobile/synthetic/threads?after=3&limit=5",
      expect.objectContaining({ credentials: "omit", redirect: "error" })
    );
    const options = transport.mock.calls[0]?.[1];
    expect(new Headers(options?.headers).get("authorization")).toBe(
      "Bearer synthetic-request-token"
    );
  } finally {
    vi.unstubAllGlobals();
  }
});
