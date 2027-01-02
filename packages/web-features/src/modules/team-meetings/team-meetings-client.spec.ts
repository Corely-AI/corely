import { describe, expect, it } from "vitest";
import type { ApiClient } from "@corely/auth-client";
import { createTeamMeetingsClient } from "./team-meetings-client";
import {
  action,
  actionList,
  benId,
  budgetItemId,
  decisionId,
  hiringItemId,
  meetingDetail,
  meetingId,
  meetingList,
  taskId,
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

  it("records, edits and corrects decisions and closes the meeting", async () => {
    const { sent, client } = setup();
    await client.recordDecision(
      meetingId,
      { agendaItemId: budgetItemId, text: "Hire one temp" },
      "key-record"
    );
    expect(sent()).toEqual([
      "POST",
      `/team-meetings/${meetingId}/decisions`,
      { agendaItemId: budgetItemId, text: "Hire one temp" },
      "key-record",
    ]);
    await client.updateDecision(
      meetingId,
      decisionId,
      { text: "Hire two temps", expectedVersion: 5 },
      "key-edit"
    );
    expect(sent()).toEqual([
      "PATCH",
      `/team-meetings/${meetingId}/decisions/${decisionId}`,
      { text: "Hire two temps", expectedVersion: 5 },
      "key-edit",
    ]);
    await client.correctDecision(meetingId, decisionId, "Two temps, not one", "key-correct");
    expect(sent()).toEqual([
      "POST",
      `/team-meetings/${meetingId}/decisions/${decisionId}/corrections`,
      { text: "Two temps, not one" },
      "key-correct",
    ]);
    await client.close(meetingId, 6, "key-close");
    expect(sent()).toEqual([
      "POST",
      `/team-meetings/${meetingId}/close`,
      { expectedVersion: 6 },
      "key-close",
    ]);
  });

  it("reads, creates and links follow-up tasks as a list of their own", async () => {
    const list = actionList({ items: [action()] });
    const { last, sent, client } = setup(list);
    const signal = new AbortController().signal;
    await expect(client.actions(meetingId, signal)).resolves.toEqual(list);
    expect(last()).toEqual({
      path: `/team-meetings/${meetingId}/actions`,
      options: { headers: scoped },
      context: { workspaceScope: "none", signal, idempotencyKey: undefined },
    });
    const create = {
      title: "Book the temp",
      ownerStaffId: benId,
      dueAt: null,
      agendaItemId: budgetItemId,
      decisionId: null,
    };
    await expect(client.createAction(meetingId, create, "key-create")).resolves.toEqual(list);
    expect(sent()).toEqual(["POST", `/team-meetings/${meetingId}/actions`, create, "key-create"]);
    const link = { taskId, agendaItemId: null, decisionId };
    await client.linkAction(meetingId, link, "key-link");
    expect(sent()).toEqual(["POST", `/team-meetings/${meetingId}/actions/link`, link, "key-link"]);
    // A meeting is not a list of tasks: the answer is checked against its own schema.
    const wrong = setup(meetingDetail());
    await expect(wrong.client.actions(meetingId)).rejects.toThrow();
  });

  it("deletes a meeting at the expected version", async () => {
    const { sent, client } = setup({ id: meetingId, deleted: true });
    await expect(client.remove(meetingId, 7, "key-delete")).resolves.toEqual({
      id: meetingId,
      deleted: true,
    });
    expect(sent()).toEqual([
      "DELETE",
      `/team-meetings/${meetingId}`,
      { expectedVersion: 7 },
      "key-delete",
    ]);
    const refused = setup({ id: meetingId, deleted: false });
    await expect(refused.client.remove(meetingId, 7, "key-delete")).rejects.toThrow();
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
