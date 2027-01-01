import type { ReactNode } from "react";
import {
  dehydrate,
  onlineManager,
  QueryClient,
  QueryClientProvider,
  type InfiniteData,
} from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListNotificationsResponse } from "@corely/contracts";
import { setActiveWorkspaceId } from "@corely/web-shared/shared/workspaces/workspace-store";
import { notificationListKey, notificationUnreadCountKey } from "../api/queries";
import {
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
} from "../hooks/use-notifications-mutations";

const api = vi.hoisted(() => ({ markRead: vi.fn(), markAllRead: vi.fn() }));
vi.mock("@/lib/notifications-api", () => ({ notificationsApi: api }));

const deferred = () => {
  let resolve: () => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
};

/** Two loaded unread rows out of five. No query is mounted, so nothing refreshes the cache. */
const setup = () => {
  const client = new QueryClient();
  const keys = { list: notificationListKey("all"), count: notificationUnreadCountKey() };
  client.setQueryData(keys.list, {
    pages: [{ items: ["a", "b"].map((id) => ({ id, readAt: null })), pageInfo: {} }],
    pageParams: [1],
  });
  client.setQueryData(keys.count, 5);
  const one = deferred();
  const all = deferred();
  api.markRead.mockReturnValue(one.promise);
  api.markAllRead.mockReturnValue(all.promise);
  const { result } = renderHook(
    () => ({ one: useMarkNotificationRead(), all: useMarkAllNotificationsRead() }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    }
  );
  const state = () => ({
    count: client.getQueryData(keys.count),
    unread: client
      .getQueryData<InfiniteData<ListNotificationsResponse>>(keys.list)
      ?.pages.flatMap(({ items }) => items.filter(({ readAt }) => !readAt).map(({ id }) => id)),
  });
  const start = async () => {
    act(() => result.current.one.mutate("a"));
    await waitFor(() => expect(state()).toEqual({ count: 4, unread: ["b"] }));
    act(() => result.current.all.mutate());
    await waitFor(() => expect(state()).toEqual({ count: 0, unread: [] }));
  };
  const settle = async (name: "one" | "all", ok: boolean) => {
    const request = { one, all }[name];
    act(() => (ok ? request.resolve() : request.reject(new Error("offline"))));
    await waitFor(() => expect(result.current[name].isPending).toBe(false));
  };
  return { client, state, start, settle, hooks: result };
};

describe("overlapping read requests without a refresh", () => {
  beforeEach(() => setActiveWorkspaceId("workspace-a"));
  afterEach(() => setActiveWorkspaceId(null));

  it("keeps a successful mark-all when an earlier single read fails afterwards", async () => {
    const { start, settle, state } = setup();
    await start();
    await settle("all", true);
    await settle("one", false);
    expect(state()).toEqual({ count: 0, unread: [] });
  });

  it("marks everything read when the single read fails before mark-all succeeds", async () => {
    const { start, settle, state } = setup();
    await start();
    await settle("one", false);
    await settle("all", true);
    expect(state()).toEqual({ count: 0, unread: [] });
  });

  it("keeps a successful single read when mark-all fails", async () => {
    const { start, settle, state } = setup();
    await start();
    await settle("one", true);
    await settle("all", false);
    expect(state()).toEqual({ count: 4, unread: ["b"] });
  });

  it("restores everything when both fail, in either order", async () => {
    for (const order of [
      ["one", "all"],
      ["all", "one"],
    ] as const) {
      const { start, settle, state } = setup();
      await start();
      await settle(order[0], false);
      await settle(order[1], false);
      expect(state()).toEqual({ count: 5, unread: ["a", "b"] });
    }
  });

  it("keeps a paused request storable in the offline cache", async () => {
    const { client, state, hooks } = setup();
    onlineManager.setOnline(false);
    try {
      act(() => hooks.current.one.mutate("a"));
      await waitFor(() => expect(hooks.current.one.isPaused).toBe(true));
      expect(state()).toEqual({ count: 4, unread: ["b"] });
      const snapshot = dehydrate(client);
      expect(snapshot.mutations).toHaveLength(1);
      expect(structuredClone(snapshot)).toEqual(snapshot);
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("ignores a list that an older version left in the offline cache", async () => {
    const { client, start, state } = setup();
    client.setQueryData(
      ["notifications", "list", { workspaceId: "workspace-a", page: 1, status: "all" }],
      { items: [], pageInfo: {} }
    );
    await start();
    expect(state()).toEqual({ count: 0, unread: [] });
  });

  it("does not change another workspace when a request fails after switching", async () => {
    const { client, start, settle, state } = setup();
    await start();
    setActiveWorkspaceId("workspace-b");
    client.setQueryData(notificationUnreadCountKey(), 7);
    await settle("all", false);
    await settle("one", false);
    expect(client.getQueryData(notificationUnreadCountKey())).toBe(7);
    expect(state()).toEqual({ count: 5, unread: ["a", "b"] });
  });
});
