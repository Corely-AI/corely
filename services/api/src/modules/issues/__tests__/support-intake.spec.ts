import { describe, expect, it } from "vitest";
import { SupportTicketDetailSchema, SupportTicketListSchema } from "@corely/contracts";
import { as, key, supportHarness } from "./support-test-harness";

describe("helpdesk intake (HELP-01)", () => {
  it("takes requester, tenant and workspace from the trusted context only", async () => {
    const h = supportHarness();
    const detail = await h.tickets.submit(
      {
        category: "ACCESS",
        title: "Cannot sign in to payroll",
        description: "Password reset link expired.",
        idempotencyKey: key(1),
      },
      as("employee-a")
    );
    const stored = h.repo.tickets.get(detail.ticket.id);
    expect(stored).toMatchObject({
      tenantId: "tenant-a",
      workspaceId: "workspace-a",
      requesterUserId: "employee-a",
      status: "NEW",
      category: "ACCESS",
    });
    await expect(
      h.tickets.submit(
        {
          category: "ACCESS",
          title: "Spoofed",
          description: "x",
          idempotencyKey: key(2),
          requesterUserId: "agent-a",
          workspaceId: "workspace-b",
        },
        as("employee-a")
      )
    ).rejects.toMatchObject({ status: 400 });
  });

  it("validates category and text and refuses client-supplied documents", async () => {
    const h = supportHarness();
    const base = {
      category: "OTHER",
      title: "Printer",
      description: "Jammed",
      idempotencyKey: key(1),
    };
    const submit = (patch: object) => h.tickets.submit({ ...base, ...patch }, as("employee-a"));
    await expect(submit({ category: "HR" })).rejects.toMatchObject({ status: 400 });
    await expect(submit({ title: "ab" })).rejects.toMatchObject({ status: 400 });
    await expect(submit({ description: "" })).rejects.toMatchObject({ status: 400 });
    await expect(submit({ idempotencyKey: "short" })).rejects.toMatchObject({ status: 400 });
    // A client can never point a ticket at a stored document.
    await expect(
      submit({ attachments: [{ documentId: "doc-1", kind: "IMAGE" }] })
    ).rejects.toMatchObject({ status: 400 });
    expect(h.repo.tickets.size).toBe(0);
  });

  it("replays a submission without a second ticket, event or audit entry", async () => {
    const h = supportHarness();
    const input = {
      category: "SOFTWARE",
      title: "Editor crashes",
      description: "On save.",
      idempotencyKey: key(7),
    };
    const first = await h.tickets.submit(input, as("employee-a"));
    const second = await h.tickets.submit(input, as("employee-a"));
    expect(second.ticket.id).toBe(first.ticket.id);
    expect(h.repo.tickets.size).toBe(1);
    expect(h.events).toHaveLength(1);
    expect(h.audits).toHaveLength(1);
    // The same key from another employee is a different ticket.
    const other = await h.tickets.submit(input, as("employee-b"));
    expect(other.ticket.id).not.toBe(first.ticket.id);
  });

  it("gives the requester a safe view without queue fields, notes or history", async () => {
    const h = supportHarness();
    const { ticket } = await h.submit();
    await h.tickets.command(
      ticket.id,
      { action: "assign", version: 0, assigneeUserId: "agent-a" },
      as("agent-a")
    );
    await h.messages.post(
      ticket.id,
      { visibility: "INTERNAL", body: "Suspect a failed SSD.", idempotencyKey: key(2) },
      as("agent-a")
    );
    await h.messages.post(
      ticket.id,
      { visibility: "REPLY", body: "Please hold the power key.", idempotencyKey: key(3) },
      as("agent-a")
    );

    const mine = SupportTicketDetailSchema.parse(
      await h.tickets.detail(ticket.id, as("employee-a"))
    );
    expect(mine.viewer).toBe("REQUESTER");
    expect(mine.ticket.queue).toBeUndefined();
    expect(mine.messages.map((message) => message.body)).toEqual(["Please hold the power key."]);
    expect(mine.messages[0]).not.toHaveProperty("authorUserId");
    expect(mine.history).toEqual([]);
    expect(mine.links).toEqual([]);
    expect(JSON.stringify(mine)).not.toContain("failed SSD");
    expect(JSON.stringify(mine)).not.toContain("agent-a");

    const list = SupportTicketListSchema.parse(await h.tickets.list({}, as("employee-a")));
    expect(list.items).toHaveLength(1);
    expect(list.items[0].queue).toBeUndefined();
    expect(list).toMatchObject({ canSubmit: true, canManage: false });
  });

  it("hides tickets from other employees, other workspaces and the queue view", async () => {
    const h = supportHarness();
    const { ticket } = await h.submit("employee-a");
    await expect(h.tickets.detail(ticket.id, as("employee-b"))).rejects.toMatchObject({
      status: 404,
    });
    expect((await h.tickets.list({}, as("employee-b"))).items).toEqual([]);
    await expect(h.tickets.list({ view: "queue" }, as("employee-a"))).rejects.toMatchObject({
      status: 403,
    });
    // An agent of another workspace in the same tenant cannot reach the ticket.
    await expect(h.tickets.detail(ticket.id, as("agent-a", "workspace-b"))).rejects.toMatchObject({
      status: 404,
    });
    expect((await h.tickets.list({ view: "queue" }, as("agent-a", "workspace-b"))).total).toBe(0);
    await expect(
      h.messages.post(
        ticket.id,
        { visibility: "REPLY", body: "Me too", idempotencyKey: key(9) },
        as("employee-b")
      )
    ).rejects.toMatchObject({ status: 404 });
  });

  it("requires the app, a workspace and the matching permission on every request", async () => {
    const h = supportHarness();
    const { ticket } = await h.submit();
    await expect(
      h.tickets.list({}, { tenantId: "tenant-a", userId: "employee-a" })
    ).rejects.toMatchObject({ status: 403 });
    h.state.grants.set("employee-a", ["helpdesk.own.read"]);
    await expect(h.submit("employee-a", 2)).rejects.toMatchObject({ status: 403 });
    expect((await h.tickets.detail(ticket.id, as("employee-a"))).canReply).toBe(false);
    // Revoking the grant stops access on the next request.
    h.state.grants.set("employee-a", []);
    await expect(h.tickets.detail(ticket.id, as("employee-a"))).rejects.toMatchObject({
      status: 403,
    });
    h.state.grants.set("agent-a", []);
    await expect(h.tickets.list({ view: "queue" }, as("agent-a"))).rejects.toMatchObject({
      status: 403,
    });
    h.state.enabled = false;
    await expect(h.tickets.list({}, as("agent-b"))).rejects.toMatchObject({ status: 403 });
  });
});
