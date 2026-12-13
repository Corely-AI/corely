import { describe, expect, it } from "vitest";
import { SupportReportSchema, SupportResponseDueEvent } from "@corely/contracts";
import { as, key, supportHarness } from "./support-test-harness";

const reply = (n: number) => ({
  visibility: "REPLY" as const,
  body: "We are on it.",
  idempotencyKey: key(n),
});
const dueEvents = (h: ReturnType<typeof supportHarness>) =>
  h.events.filter((event) => event.eventType === SupportResponseDueEvent);
const reminders = (h: ReturnType<typeof supportHarness>) =>
  h.notifications.filter((n) => n.type === "helpdesk.ticket.response-due");
const deliver = (h: ReturnType<typeof supportHarness>, index = 0) =>
  h.tickets.deliverResponseReminder("tenant-a", dueEvents(h)[index].payload);

describe("helpdesk response target (HELP-03)", () => {
  it("starts one elapsed-time clock at submission and schedules a single due event", async () => {
    const h = supportHarness();
    const { ticket } = await h.submit();
    const target = (await h.tickets.detail(ticket.id, as("agent-a"))).ticket.queue?.responseTarget;
    expect(target).toEqual({
      startedAt: "2026-12-01T09:00:00.000Z",
      dueAt: "2026-12-02T09:00:00.000Z",
      respondedAt: null,
      state: "PENDING",
    });
    expect(dueEvents(h)).toHaveLength(1);
    expect(dueEvents(h)[0].availableAt?.toISOString()).toBe("2026-12-02T09:00:00.000Z");
  });

  it("uses the workspace target for new clocks only", async () => {
    const h = supportHarness();
    const first = (await h.submit("employee-a", 1)).ticket;
    await expect(
      h.desk.updateSettings({ responseTargetHours: 4 }, as("employee-a"))
    ).rejects.toMatchObject({
      status: 403,
    });
    await expect(
      h.desk.updateSettings({ responseTargetHours: 0 }, as("agent-a"))
    ).rejects.toMatchObject({
      status: 400,
    });
    expect(await h.desk.updateSettings({ responseTargetHours: 4 }, as("agent-a"))).toEqual({
      responseTargetHours: 4,
    });
    const second = (await h.submit("employee-a", 2)).ticket;
    const due = async (id: string) =>
      (await h.tickets.detail(id, as("agent-a"))).ticket.queue?.responseTarget?.dueAt;
    expect(await due(first.id)).toBe("2026-12-02T09:00:00.000Z");
    expect(await due(second.id)).toBe("2026-12-01T13:00:00.000Z");
  });

  it("stops the clock on the first requester-visible reply, not on a note or status change", async () => {
    const h = supportHarness();
    const { ticket } = await h.submit();
    const state = async () =>
      (await h.tickets.detail(ticket.id, as("agent-a"))).ticket.queue?.responseTarget;
    h.advance(2);
    await h.messages.post(
      ticket.id,
      { visibility: "INTERNAL", body: "Looking", idempotencyKey: key(2) },
      as("agent-a")
    );
    await h.tickets.command(
      ticket.id,
      { action: "status", version: 0, status: "WAITING" },
      as("agent-a")
    );
    expect((await state())?.respondedAt).toBeNull();
    h.advance(1);
    await h.messages.post(ticket.id, reply(3), as("agent-a"));
    expect(await state()).toMatchObject({ respondedAt: "2026-12-01T12:00:00.000Z", state: "MET" });
    h.advance(48);
    await h.messages.post(ticket.id, reply(4), as("agent-a"));
    expect((await state())?.respondedAt).toBe("2026-12-01T12:00:00.000Z");
  });

  it("marks late answers as missed and unanswered tickets as overdue in the queue", async () => {
    const h = supportHarness();
    const late = (await h.submit("employee-a", 1)).ticket;
    const waiting = (await h.submit("employee-b", 2)).ticket;
    h.advance(25);
    const overdue = await h.tickets.list({ view: "queue", overdue: "true" }, as("agent-a"));
    expect(overdue.items.map((t) => t.id).sort()).toEqual([late.id, waiting.id].sort());
    await h.messages.post(late.id, reply(3), as("agent-a"));
    const after = await h.tickets.list({ view: "queue", overdue: "true" }, as("agent-a"));
    expect(after.items.map((t) => t.id)).toEqual([waiting.id]);
    expect(after.items[0].queue?.responseTarget?.state).toBe("OVERDUE");
    expect(
      (await h.tickets.detail(late.id, as("agent-a"))).ticket.queue?.responseTarget?.state
    ).toBe("MISSED");
  });

  it("reminds the assignee once per clock, even when the event is delivered repeatedly", async () => {
    const h = supportHarness();
    const { ticket } = await h.submit();
    await h.tickets.command(
      ticket.id,
      { action: "assign", version: 0, assigneeUserId: "agent-a" },
      as("agent-b")
    );
    h.advance(25);
    await deliver(h);
    await h.tickets.command(
      ticket.id,
      { action: "assign", version: 1, assigneeUserId: "agent-b" },
      as("agent-a")
    );
    await deliver(h);
    expect(reminders(h)).toHaveLength(1);
    expect(reminders(h)[0]).toMatchObject({
      recipientUserIds: ["agent-a"],
      dedupeKey: `helpdesk.response-due:${ticket.id}:2026-12-01T09:00:00.000Z`,
    });
    expect(reminders(h)[0].body).toBeUndefined();
  });

  it("drops obsolete reminders after a reply, a resolution, a newer clock or lost access", async () => {
    const h = supportHarness();
    const assign = (id: string, assigneeUserId = "agent-a") =>
      h.tickets.command(id, { action: "assign", version: 0, assigneeUserId }, as("agent-b"));

    const answered = (await h.submit("employee-a", 1)).ticket;
    await assign(answered.id);
    await h.messages.post(answered.id, reply(11), as("agent-a"));

    const resolved = (await h.submit("employee-a", 2)).ticket;
    await assign(resolved.id);
    await h.tickets.command(
      resolved.id,
      { action: "status", version: 1, status: "RESOLVED" },
      as("agent-a")
    );

    const unassigned = (await h.submit("employee-a", 3)).ticket;

    const revoked = (await h.submit("employee-a", 4)).ticket;
    await assign(revoked.id, "agent-b");

    h.advance(25);
    h.state.grants.set("agent-b", []);
    for (const index of [0, 1, 2, 3]) {
      await deliver(h, index);
    }
    expect(reminders(h)).toHaveLength(0);
    expect(unassigned.id).toBeTruthy();

    // Reopening starts a new clock; the first clock's event no longer applies.
    await h.tickets.command(
      resolved.id,
      { action: "status", version: 2, status: "REOPENED" },
      as("employee-a")
    );
    expect(dueEvents(h)).toHaveLength(5);
    h.advance(25);
    await deliver(h, 1);
    expect(reminders(h)).toHaveLength(0);
    await deliver(h, 4);
    expect(reminders(h)).toHaveLength(1);

    h.state.enabled = false;
    await expect(deliver(h, 2)).resolves.toBeUndefined();
  });

  it("reports queue counts and timings from ticket records without per-person figures", async () => {
    const h = supportHarness();
    const within = (await h.submit("employee-a", 1)).ticket;
    const late = (await h.submit("employee-a", 2)).ticket;
    await h.submit("employee-b", 3);
    h.advance(1);
    await h.messages.post(within.id, reply(11), as("agent-a"));
    h.advance(29);
    await h.messages.post(late.id, reply(12), as("agent-b"));
    await h.tickets.command(
      late.id,
      { action: "status", version: 1, status: "RESOLVED" },
      as("agent-b")
    );
    const awaiting = (await h.submit("employee-b", 4)).ticket;
    await h.tickets.command(
      awaiting.id,
      { action: "assign", version: 0, assigneeUserId: "agent-a" },
      as("agent-a")
    );

    const period = { from: "2026-12-01", to: "2026-12-02" };
    await expect(h.desk.report(period, as("employee-a"))).rejects.toMatchObject({ status: 403 });
    await expect(
      h.desk.report({ from: "2026-12-02", to: "2026-12-01" }, as("agent-a"))
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      h.desk.report({ from: "2025-01-01", to: "2026-12-01" }, as("agent-a"))
    ).rejects.toMatchObject({ status: 400 });

    const report = SupportReportSchema.parse(await h.desk.report(period, as("agent-a")));
    expect(report).toMatchObject({
      responseTargetHours: 24,
      opened: 4,
      openedByCategory: { HARDWARE: 4, ACCESS: 0 },
      resolved: 1,
      respondedWithinTarget: 1,
      respondedAfterTarget: 1,
      awaitingWithinTarget: 1,
      awaitingOverdue: 1,
      medianFirstResponseMinutes: 930,
      openNow: 3,
      overdueNow: 1,
      unassignedNow: 2,
    });
    const text = JSON.stringify(report);
    for (const userId of ["agent-a", "agent-b", "employee-a", "employee-b"]) {
      expect(text).not.toContain(userId);
    }
    // Another workspace of the same tenant has its own, empty report.
    expect((await h.desk.report(period, as("agent-a", "workspace-b"))).opened).toBe(0);
    await h.tickets.command(
      late.id,
      { action: "status", version: 2, status: "REOPENED" },
      as("employee-a")
    );
    expect((await h.desk.report(period, as("agent-a"))).resolved).toBe(1);
  });
});
