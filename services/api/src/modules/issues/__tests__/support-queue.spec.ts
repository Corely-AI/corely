import { describe, expect, it } from "vitest";
import { ForbiddenException } from "@nestjs/common";
import { as, key, supportHarness } from "./support-test-harness";

const note = (n: number, body = "Internal: check the asset register") => ({
  visibility: "INTERNAL" as const,
  body,
  idempotencyKey: key(n),
});
const reply = (n: number, body = "We are looking into it.") => ({
  visibility: "REPLY" as const,
  body,
  idempotencyKey: key(n),
});

describe("helpdesk queue (HELP-02)", () => {
  it("revalidates both readers and the published version before sending a draft", async () => {
    const h = supportHarness();
    const { ticket } = await h.submit();
    const draft = {
      ...reply(88),
      draftOutcome: "USED",
      draftSources: [{ id: "7b0c3c64-6f0e-4a55-9a53-1f6f0a1c2d3e", version: 2 }],
    };
    const deny = async (_id: string, context: { userId: string }) => {
      if (context.userId === "employee-a") throw new ForbiddenException();
      return { published: { version: 2 } };
    };
    h.detailPublished.mockImplementation(deny);
    await expect(h.messages.post(ticket.id, draft, as("agent-a"))).rejects.toMatchObject({
      response: { code: "Helpdesk:DRAFT_SOURCE_CHANGED" },
    });
    h.detailPublished.mockResolvedValue({ published: { version: 3 } });
    await expect(h.messages.post(ticket.id, draft, as("agent-a"))).rejects.toMatchObject({
      status: 409,
    });
    expect((await h.tickets.detail(ticket.id, as("employee-a"))).messages).toEqual([]);
    expect(h.notifications).toEqual([]);

    h.detailPublished.mockResolvedValue({ published: { version: 2 } });
    await h.messages.post(ticket.id, draft, as("agent-a"));
    h.detailPublished.mockImplementation(deny);
    // A replay of an already accepted message must not send again or recheck stale sources.
    await h.messages.post(ticket.id, draft, as("agent-a"));
    expect((await h.tickets.detail(ticket.id, as("employee-a"))).messages).toHaveLength(1);
    expect(h.notifications).toHaveLength(1);
  });
  it("lets agents filter, assign, prioritize and move tickets through explicit statuses", async () => {
    const h = supportHarness();
    const a = (await h.submit("employee-a", 1, "Laptop will not start")).ticket;
    const b = (await h.submit("employee-b", 2, "VPN drops every hour")).ticket;

    let detail = await h.tickets.command(
      a.id,
      { action: "assign", version: 0, assigneeUserId: "agent-b" },
      as("agent-a")
    );
    detail = await h.tickets.command(
      a.id,
      { action: "priority", version: 1, priority: "URGENT" },
      as("agent-a")
    );
    detail = await h.tickets.command(
      a.id,
      { action: "status", version: 2, status: "IN_PROGRESS" },
      as("agent-b")
    );
    expect(detail.ticket).toMatchObject({ status: "IN_PROGRESS", version: 3 });
    expect(detail.ticket.queue).toMatchObject({ priority: "URGENT", assigneeUserId: "agent-b" });
    expect(detail.history.map((entry) => entry.type)).toEqual([
      "CREATED",
      "ASSIGNED",
      "PRIORITY_CHANGED",
      "STATUS_CHANGED",
    ]);

    const queue = (query: object) => h.tickets.list({ view: "queue", ...query }, as("agent-a"));
    expect((await queue({})).total).toBe(2);
    expect((await queue({ assignee: "unassigned" })).items.map((t) => t.id)).toEqual([b.id]);
    expect((await queue({ assignee: "agent-b" })).items.map((t) => t.id)).toEqual([a.id]);
    expect((await queue({ assignee: "me" })).total).toBe(0);
    expect((await queue({ priority: "URGENT" })).items.map((t) => t.id)).toEqual([a.id]);
    expect((await queue({ status: "NEW" })).items.map((t) => t.id)).toEqual([b.id]);
    expect((await queue({ q: "vpn" })).items.map((t) => t.id)).toEqual([b.id]);
    await expect(queue({ sort: "anything" })).rejects.toMatchObject({ status: 400 });

    await expect(
      h.tickets.command(a.id, { action: "status", version: 3, status: "CLOSED" }, as("agent-a"))
    ).rejects.toMatchObject({ response: { code: "Helpdesk:INVALID_STATUS_TRANSITION" } });
  });

  it("rejects a stale version so concurrent agents cannot overwrite each other", async () => {
    const h = supportHarness();
    const { ticket } = await h.submit();
    const assign = (userId: string, assigneeUserId: string) =>
      h.tickets.command(ticket.id, { action: "assign", version: 0, assigneeUserId }, as(userId));
    await assign("agent-a", "agent-a");
    await expect(assign("agent-b", "agent-b")).rejects.toMatchObject({
      response: { code: "Helpdesk:STALE_VERSION" },
    });
    expect(h.repo.tickets.get(ticket.id)?.assigneeUserId).toBe("agent-a");
    // A lost race at the storage layer is reported the same way.
    const original = h.repo.update.bind(h.repo);
    h.repo.update = async () => false;
    await expect(
      h.tickets.command(
        ticket.id,
        { action: "priority", version: 1, priority: "LOW" },
        as("agent-a")
      )
    ).rejects.toMatchObject({ response: { code: "Helpdesk:STALE_VERSION" } });
    h.repo.update = original;
    expect(h.notifications.filter((n) => n.type === "helpdesk.ticket.assigned")).toHaveLength(0);
  });

  it("rejects a requester reply when a resolution wins the ticket lock", async () => {
    const h = supportHarness();
    const { ticket } = await h.submit();
    const setStatus = (version: number, status: string) =>
      h.tickets.command(ticket.id, { action: "status", version, status }, as("agent-a"));
    await setStatus(0, "IN_PROGRESS");
    await setStatus(1, "WAITING");

    const findForUpdate = h.repo.findForUpdate.bind(h.repo);
    h.repo.findForUpdate = async (scope, id) => {
      await setStatus(2, "RESOLVED");
      return findForUpdate(scope, id);
    };

    await expect(h.messages.post(ticket.id, reply(2), as("employee-a"))).rejects.toMatchObject({
      response: { code: "Helpdesk:TICKET_CLOSED" },
    });
    expect(h.repo.tickets.get(ticket.id)).toMatchObject({ status: "RESOLVED", version: 3 });
    expect(h.repo.messages).toHaveLength(0);
  });

  it("only assigns people who can currently work the queue and notifies them once", async () => {
    const h = supportHarness();
    const { ticket } = await h.submit();
    await expect(
      h.tickets.command(
        ticket.id,
        { action: "assign", version: 0, assigneeUserId: "employee-b" },
        as("agent-a")
      )
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      h.tickets.command(
        ticket.id,
        { action: "assign", version: 0, assigneeUserId: "agent-a" },
        as("employee-a")
      )
    ).rejects.toMatchObject({ status: 403 });

    const command = { action: "assign", version: 0, assigneeUserId: "agent-b" };
    await h.tickets.command(ticket.id, command, as("agent-a"));
    // A retry of the same request carries the old version and changes nothing.
    await expect(h.tickets.command(ticket.id, command, as("agent-a"))).rejects.toMatchObject({
      response: { code: "Helpdesk:STALE_VERSION" },
    });
    const assigned = h.notifications.filter((n) => n.type === "helpdesk.ticket.assigned");
    expect(assigned).toHaveLength(1);
    expect(assigned[0]).toMatchObject({
      recipientUserIds: ["agent-b"],
      resource: { url: `/support/tickets/${ticket.id}` },
    });
    expect(assigned[0].body).toBeUndefined();
  });

  it("keeps internal notes away from the requester, notifications, audit and search", async () => {
    const h = supportHarness();
    const { ticket } = await h.submit();
    await h.tickets.command(
      ticket.id,
      { action: "assign", version: 0, assigneeUserId: "agent-a" },
      as("agent-b")
    );
    const before = h.repo.tickets.get(ticket.id);
    const notified = h.notifications.length;

    await h.messages.post(ticket.id, note(2, "Internal: user was warned twice"), as("agent-a"));
    expect(h.notifications).toHaveLength(notified);
    // The ticket row is untouched, so the requester sees no changed timestamp or version.
    expect(h.repo.tickets.get(ticket.id)).toEqual(before);

    await h.messages.post(ticket.id, reply(3, "Please restart and try again."), as("agent-a"));
    const agentView = await h.tickets.detail(ticket.id, as("agent-b"));
    expect(agentView.messages.map((m) => m.visibility)).toEqual(["INTERNAL", "REPLY"]);
    const mine = await h.tickets.detail(ticket.id, as("employee-a"));
    expect(mine.messages.map((m) => m.visibility)).toEqual(["REPLY"]);

    const published = JSON.stringify([h.notifications, h.audits, h.events]);
    expect(published).not.toContain("warned twice");
    expect(published).not.toContain("restart and try again");
    for (const view of ["mine", "queue"] as const) {
      const viewer = view === "mine" ? "employee-a" : "agent-a";
      expect((await h.tickets.list({ view, q: "warned" }, as(viewer))).total).toBe(0);
    }
    await expect(h.messages.post(ticket.id, note(4), as("employee-a"))).rejects.toMatchObject({
      status: 403,
    });
  });

  it("does not duplicate a retried reply or its notification", async () => {
    const h = supportHarness();
    const { ticket } = await h.submit();
    const input = reply(2);
    await h.messages.post(ticket.id, input, as("agent-a"));
    const audits = h.audits.length;
    const again = await h.messages.post(ticket.id, input, as("agent-a"));
    expect(again.messages).toHaveLength(1);
    expect(h.audits).toHaveLength(audits);
    const replies = h.notifications.filter((n) => n.type === "helpdesk.ticket.reply");
    expect(replies).toHaveLength(1);
    expect(replies[0].recipientUserIds).toEqual(["employee-a"]);
    // The same key from another agent is a separate message.
    expect((await h.messages.post(ticket.id, input, as("agent-b"))).messages).toHaveLength(2);
  });

  it("routes requester replies to the assignee and resumes a waiting ticket", async () => {
    const h = supportHarness();
    const { ticket } = await h.submit();
    await h.tickets.command(
      ticket.id,
      { action: "assign", version: 0, assigneeUserId: "agent-a" },
      as("agent-a")
    );
    await h.tickets.command(
      ticket.id,
      { action: "status", version: 1, status: "WAITING" },
      as("agent-a")
    );
    const detail = await h.messages.post(
      ticket.id,
      reply(2, "Here is the serial."),
      as("employee-a")
    );
    expect(detail.ticket.status).toBe("IN_PROGRESS");
    expect(h.notifications.at(-1)).toMatchObject({
      type: "helpdesk.ticket.requester-reply",
      recipientUserIds: ["agent-a"],
    });
    // The assignee loses queue access: the next requester reply notifies nobody.
    h.state.grants.set("agent-a", []);
    const count = h.notifications.length;
    await h.messages.post(ticket.id, reply(3, "Any news?"), as("employee-a"));
    expect(h.notifications).toHaveLength(count);
  });

  it("retains history across resolve and reopen and restricts what a requester may change", async () => {
    const h = supportHarness();
    const { ticket } = await h.submit();
    const status = (userId: string, version: number, next: string) =>
      h.tickets.command(ticket.id, { action: "status", version, status: next }, as(userId));

    await expect(status("employee-a", 0, "RESOLVED")).rejects.toMatchObject({ status: 403 });
    await expect(status("employee-a", 0, "REOPENED")).rejects.toMatchObject({ status: 403 });
    let detail = await status("agent-a", 0, "RESOLVED");
    expect(detail.ticket.resolvedAt).not.toBeNull();
    expect(h.notifications.at(-1)).toMatchObject({
      type: "helpdesk.ticket.status",
      recipientUserIds: ["employee-a"],
    });
    await expect(
      h.messages.post(ticket.id, reply(2, "Still broken"), as("employee-a"))
    ).rejects.toMatchObject({ response: { code: "Helpdesk:TICKET_CLOSED" } });
    await expect(status("employee-b", 1, "REOPENED")).rejects.toMatchObject({ status: 404 });

    detail = await status("employee-a", 1, "REOPENED");
    expect(detail).toMatchObject({ canReply: true, canReopen: false });
    expect(detail.ticket).toMatchObject({ status: "REOPENED", resolvedAt: null });
    const agentView = await h.tickets.detail(ticket.id, as("agent-a"));
    expect(agentView.history.map((entry) => entry.detail?.to ?? entry.type)).toEqual([
      "CREATED",
      "RESOLVED",
      "REOPENED",
    ]);
  });

  it("links tasks and requests by reference through their owners without copying them", async () => {
    const h = supportHarness();
    const { ticket } = await h.submit();
    const link = (userId: string, body: object | string, remove = false) =>
      h.desk.link(ticket.id, body, remove, as(userId));
    await expect(link("employee-a", { kind: "task", id: "task-1" })).rejects.toMatchObject({
      status: 403,
    });
    await expect(link("agent-a", { kind: "task", id: "task-secret" })).rejects.toMatchObject({
      status: 404,
    });
    await expect(link("agent-a", { kind: "asset", id: "a-1" })).rejects.toMatchObject({
      status: 400,
    });
    await link("agent-a", { kind: "task", id: "task-1" });
    let detail = await link("agent-a", { kind: "request", id: "request-1" });
    // Adding the same link again is a no-op.
    await link("agent-a", { kind: "request", id: "request-1" });
    expect(detail.links).toEqual([
      { kind: "task", id: "task-1", linkId: "link-1", status: "available" },
      { kind: "request", id: "request-1", linkId: "link-2", status: "available" },
    ]);
    // Only the reference is stored: no title, status or content of the target.
    expect(h.links.map((item) => Object.keys(item).sort())).toEqual(
      Array(2).fill([
        "fromEntityId",
        "fromEntityType",
        "id",
        "linkType",
        "metadata",
        "moduleId",
        "tenantId",
        "toEntityId",
        "toEntityType",
      ])
    );
    // When the owner stops allowing the read, the link is masked without its id.
    h.state.readableTargets.delete("request:request-1");
    detail = await h.tickets.detail(ticket.id, as("agent-a"));
    expect(detail.links[1]).toEqual({ kind: "request", linkId: "link-2", status: "unavailable" });
    expect((await h.tickets.detail(ticket.id, as("employee-a"))).links).toEqual([]);
    detail = await link("agent-a", "link-2", true);
    expect(detail.links).toHaveLength(1);
    expect(detail.history.map((entry) => entry.type).slice(-3)).toEqual([
      "LINK_ADDED",
      "LINK_ADDED",
      "LINK_REMOVED",
    ]);
    expect(detail.links[0]).toMatchObject({ kind: "task", id: "task-1" });
  });
});
