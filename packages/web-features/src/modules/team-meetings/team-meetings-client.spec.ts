import { describe, expect, it } from "vitest";
import type { ApiClient } from "@corely/auth-client";
import { createTeamMeetingsClient } from "./team-meetings-client";
import {
  action,
  actionList,
  agendaDraft,
  benId,
  budgetItemId,
  decisionId,
  decisionSearch,
  hiringItemId,
  meetingDetail,
  meetingId,
  meetingList,
  minutesDraft,
  minutesOverview,
  previousActions,
  sentMinutes,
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

  it("searches decisions with the text, the range, the participant and the page", async () => {
    const found = decisionSearch();
    const { last, client } = setup(found);
    const signal = new AbortController().signal;
    await expect(
      client.searchDecisions(
        {
          q: " temp friday ",
          from: "2027-01-31T23:00:00.000Z",
          to: "2027-02-28T23:00:00.000Z",
          participantStaffId: benId,
          page: 2,
        },
        signal
      )
    ).resolves.toEqual(found);
    expect(last()).toEqual({
      path:
        "/team-meetings/decisions?page=2&pageSize=25&q=temp+friday" +
        "&from=2027-01-31T23%3A00%3A00.000Z&to=2027-02-28T23%3A00%3A00.000Z" +
        `&participantStaffId=${benId}`,
      options: { headers: scoped },
      context: { workspaceScope: "none", signal, idempotencyKey: undefined },
    });
    // The API allows an empty query: nothing but the page is sent.
    await client.searchDecisions({ q: "", page: 1, pageSize: 10 }, signal);
    expect(last().path).toBe("/team-meetings/decisions?page=1&pageSize=10");
    const wrong = setup(meetingList());
    await expect(wrong.client.searchDecisions({ q: "", page: 1 }, signal)).rejects.toThrow();
  });

  it("reads the open follow-up of the previous meeting", async () => {
    const open = previousActions();
    const { last, client } = setup(open);
    const signal = new AbortController().signal;
    await expect(client.previousActions(meetingId, signal)).resolves.toEqual(open);
    expect(last()).toEqual({
      path: `/team-meetings/${meetingId}/previous-actions`,
      options: { headers: scoped },
      context: { workspaceScope: "none", signal, idempotencyKey: undefined },
    });
    const wrong = setup(actionList());
    await expect(wrong.client.previousActions(meetingId)).rejects.toThrow();
  });

  it("asks for a draft without a body and without an idempotency key", async () => {
    const { calls, last, client } = setup(agendaDraft());
    await expect(client.draftAgenda(meetingId)).resolves.toEqual(agendaDraft());
    // Without a key the request is never repeated by itself: one click, one draft.
    expect(last()).toEqual({
      path: `/team-meetings/${meetingId}/assist/agenda-draft`,
      options: { method: "POST", headers: scoped },
      context: { workspaceScope: "none", signal: undefined, idempotencyKey: undefined },
    });
    expect(calls).toHaveLength(1);
    const minutes = setup(minutesDraft());
    const signal = new AbortController().signal;
    await expect(minutes.client.draftMinutes(meetingId, signal)).resolves.toEqual(minutesDraft());
    expect(minutes.last()).toEqual({
      path: `/team-meetings/${meetingId}/assist/minutes-draft`,
      options: { method: "POST", headers: scoped },
      context: { workspaceScope: "none", signal, idempotencyKey: undefined },
    });
    const off = setup({ status: "unavailable" });
    await expect(off.client.draftMinutes(meetingId)).resolves.toEqual({ status: "unavailable" });
    await expect(off.client.draftAgenda(meetingId)).resolves.toEqual({ status: "unavailable" });
  });

  it("refuses a draft whose entries are not marked as unconfirmed", async () => {
    const [first] = agendaDraft().items;
    const confirmed = setup({ ...agendaDraft(), items: [{ ...first, unconfirmed: false }] });
    await expect(confirmed.client.draftAgenda(meetingId)).rejects.toThrow();
    const [drafted] = minutesDraft().decisions;
    const unsourced = setup({ ...minutesDraft(), decisions: [{ ...drafted, source: undefined }] });
    await expect(unsourced.client.draftMinutes(meetingId)).rejects.toThrow();
  });

  it("reads the minutes and sends a text at the expected version, without recipients", async () => {
    const overview = minutesOverview({ sent: [sentMinutes()] });
    const { last, sent, client } = setup(overview);
    const signal = new AbortController().signal;
    await expect(client.minutes(meetingId, signal)).resolves.toEqual(overview);
    expect(last()).toEqual({
      path: `/team-meetings/${meetingId}/minutes`,
      options: { headers: scoped },
      context: { workspaceScope: "none", signal, idempotencyKey: undefined },
    });
    const body = { text: "We hire two temps.", expectedVersion: 6 };
    await expect(client.sendMinutes(meetingId, body, "key-minutes")).resolves.toEqual(overview);
    expect(sent()).toEqual(["POST", `/team-meetings/${meetingId}/minutes`, body, "key-minutes"]);
    const wrong = setup(meetingDetail());
    await expect(wrong.client.sendMinutes(meetingId, body, "key-minutes")).rejects.toThrow();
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
