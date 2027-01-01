import { describe, expect, it } from "vitest";
import type { ApiClient } from "@corely/auth-client";
import { createTeamMeetingsClient } from "./team-meetings-client";
import {
  budgetItemId,
  hiringItemId,
  meetingDetail,
  meetingId,
  meetingList,
} from "./team-meetings-fixtures";

type RequestArgs = Parameters<ApiClient["request"]>;

/** An API that records each request and answers all of them with `answer`. */
function setup(answer: unknown = meetingDetail(), workspaceId = "workspace-1") {
  const calls: RequestArgs[] = [];
  const api: Pick<ApiClient, "request"> = {
    request: async <T>(...args: RequestArgs) => {
      calls.push(args);
      return answer as T;
    },
  };
  const last = () => {
    const [path, options, context] = calls[calls.length - 1];
    return { path, options: options ?? {}, context: context ?? {} };
  };
  /** Method, path, JSON body and idempotency key of the last request. */
  const sent = () => {
    const { path, options, context } = last();
    return [options.method, path, JSON.parse(String(options.body)), context.idempotencyKey];
  };
  return { calls, last, sent, client: createTeamMeetingsClient(api, workspaceId) };
}
const scoped = { "X-Workspace-Id": "workspace-1" };

describe("Team meetings client", () => {
  it("lists with the search, the period and the page as query parameters", async () => {
    const { last, client } = setup(meetingList());
    const signal = new AbortController().signal;
    await client.list({ q: " weekly sync ", when: "past", page: 2 }, signal);
    expect(last()).toEqual({
      path: "/team-meetings?when=past&page=2&pageSize=25&q=weekly+sync",
      options: { headers: scoped },
      context: { workspaceScope: "none", signal, idempotencyKey: undefined },
    });
    await client.list({ q: "", when: "upcoming", page: 1, pageSize: 1 }, signal);
    expect(last().path).toBe("/team-meetings?when=upcoming&page=1&pageSize=1");
  });

  it("sends every command with its idempotency key and the expected version", async () => {
    const { last, sent, client } = setup();
    await client.copy(meetingId, { startsAt: "2027-02-08T09:00:00.000Z" }, "key-copy");
    expect(sent()).toEqual([
      "POST",
      `/team-meetings/${meetingId}/copy`,
      { startsAt: "2027-02-08T09:00:00.000Z" },
      "key-copy",
    ]);
    expect(last().options.headers).toEqual({ ...scoped, "Content-Type": "application/json" });
    const itemIds = [hiringItemId, budgetItemId];
    await client.reorderAgenda(meetingId, { itemIds, expectedVersion: 4 }, "key-order");
    expect(sent()).toEqual([
      "PUT",
      `/team-meetings/${meetingId}/agenda/order`,
      { itemIds, expectedVersion: 4 },
      "key-order",
    ]);
    await client.acceptItem(meetingId, budgetItemId, 4, "key-accept");
    expect(sent()).toEqual([
      "POST",
      `/team-meetings/${meetingId}/agenda/${budgetItemId}/accept`,
      { expectedVersion: 4 },
      "key-accept",
    ]);
    await client.removeItem(meetingId, budgetItemId, 5, "key-remove");
    expect(sent()).toEqual([
      "DELETE",
      `/team-meetings/${meetingId}/agenda/${budgetItemId}`,
      { expectedVersion: 5 },
      "key-remove",
    ]);
  });

  it("rejects an answer that is not a meeting and a request without a workspace", async () => {
    const { client } = setup({ id: meetingId });
    await expect(client.detail(meetingId, new AbortController().signal)).rejects.toThrow();
    const unscoped = setup(meetingDetail(), "");
    await expect(unscoped.client.staffOptions()).rejects.toThrow("Workspace required");
    expect(unscoped.calls).toHaveLength(0);
  });

  it("asks Documents for a link and refuses anything that is not a web address", async () => {
    const expiresAt = "2027-02-01T10:00:00.000Z";
    const { last, client } = setup({ url: "https://files.example.test/a.pdf", expiresAt });
    await expect(client.documentUrl("document/7")).resolves.toBe(
      "https://files.example.test/a.pdf"
    );
    expect(last().path).toBe("/documents/document%2F7/download-url");
    const unsafe = setup({ url: "javascript:alert(1)", expiresAt });
    await expect(unsafe.client.documentUrl("document-7")).rejects.toThrow();
  });
});
