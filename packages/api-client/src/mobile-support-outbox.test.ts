import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createMobileSupportClient } from "./mobile-support";
const accountScope = { integrationId: "synthetic", accountBinding: "a".repeat(43) };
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
  const queue = createMobileSupportOutbox({ accountScope, start, followUp }, storage);
  await Promise.all([
    queue.enqueue({ threadId: null, input: first }),
    queue.enqueue({ threadId, input: second }),
  ]);
  await expect(
    queue.enqueue({ threadId: null, input: { ...first, body: "Different content" } })
  ).rejects.toThrow("different message");
  await expect(queue.flush()).rejects.toThrow("Response lost");
  expect(saved).toHaveLength(2);
  const restarted = createMobileSupportOutbox({ accountScope, start, followUp }, storage);
  await expect(restarted.flush()).resolves.toEqual([page, page]);
  expect(start.mock.calls).toEqual([[first], [first]]);
  expect(followUp.mock.calls).toEqual([[threadId, second]]);
  expect(saved).toEqual([]);
});

it("sends the scoped bearer and page cursor without cookies or redirects", async () => {
  const transport = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    Response.json({ threads: [], nextAfter: null })
  );
  vi.stubGlobal("fetch", transport);
  try {
    const client = createMobileSupportClient({
      apiOrigin: "https://fixture.example.invalid/",
      ...accountScope,
      session: async () => ({ ...accountScope, accessToken: "synthetic-request-token" }),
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

it("retains a new queued message when the signed-in account changes mid-flush", async () => {
  const accountB = { ...accountScope, accountBinding: "b".repeat(43) };
  const page = {
    thread: {
      id: "c".repeat(64),
      version: 1,
      status: "OPEN",
      createdAt: "2026-12-30T12:00:00.000Z",
      updatedAt: "2026-12-30T12:00:00.000Z",
    },
    messages: [],
    nextAfter: null,
  };
  let session = { accountBinding: accountScope.accountBinding, accessToken: "account-a-token" };
  const transport = vi.fn(async () => {
    session = { accountBinding: accountB.accountBinding, accessToken: "account-b-token" };
    return Response.json(page);
  });
  vi.stubGlobal("fetch", transport);
  try {
    let saved: PendingMobileSupportMessage[] = [];
    const storage = {
      load: async () => structuredClone(saved),
      save: async (entries: PendingMobileSupportMessage[]) => {
        saved = structuredClone(entries);
      },
    };
    const origin = "https://fixture.example.invalid/";
    const alice = createMobileSupportClient({
      ...accountScope,
      apiOrigin: origin,
      session: async () => session,
    });
    const bob = createMobileSupportClient({
      ...accountB,
      apiOrigin: origin,
      session: async () => session,
    });
    const first = { body: "First synthetic question", idempotencyKey: randomUUID() };
    const second = {
      body: "A private synthetic new question",
      idempotencyKey: randomUUID(),
      screenshot: { contentType: "image/png" as const, base64: "iVBORw0KGgo=" },
    };
    const pending = createMobileSupportOutbox(alice, storage);
    await pending.enqueue({ threadId: null, input: first });
    await pending.enqueue({ threadId: null, input: second });

    await expect(pending.flush()).rejects.toThrow("account changed");
    expect(transport).toHaveBeenCalledTimes(1);
    expect(saved).toEqual([{ accountScope, threadId: null, input: second }]);

    const wrongQueue = createMobileSupportOutbox(bob, storage);
    await expect(wrongQueue.list()).rejects.toThrow("another mobile support account");
    await expect(wrongQueue.flush()).rejects.toThrow("another mobile support account");
    expect(saved).toEqual([{ accountScope, threadId: null, input: second }]);
    expect(transport).toHaveBeenCalledTimes(1);

    session = {
      accountBinding: accountScope.accountBinding,
      accessToken: "renewed-account-a-token",
    };
    await expect(pending.flush()).resolves.toHaveLength(1);
    expect(transport).toHaveBeenCalledTimes(2);
    expect(saved).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
  }
});
