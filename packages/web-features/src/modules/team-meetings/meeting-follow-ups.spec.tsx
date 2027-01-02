import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { MeetingDetail } from "./meeting-detail";
import { parseTaskLink } from "./meeting-follow-ups";
import {
  action,
  actionList,
  benId,
  budgetItemId,
  closedMeeting,
  decision,
  decisionId,
  meetingDetail,
  meetingId,
  mira,
  mockClient,
  otherTaskId,
  participantView,
  taskId,
} from "./team-meetings-fixtures";
import type { TeamMeetingsClient } from "./team-meetings-client";
import { formatInstant } from "./team-meetings-copy";

const secondActionId = "2e1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
const thirdActionId = "3e1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";

function setup(client: TeamMeetingsClient, locale = "en") {
  render(
    <MemoryRouter initialEntries={[`/team-meetings/${meetingId}`]}>
      <MeetingDetail client={client} meetingId={meetingId} locale={locale} />
    </MemoryRouter>
  );
}
const followUps = async () =>
  within(await screen.findByRole("region", { name: "Follow-up tasks" }));
const createButtons = () => screen.queryAllByRole("button", { name: /^Create task/ });
const fill = (form: ReturnType<typeof within>, label: string, value: string) =>
  fireEvent.change(form.getByLabelText(label), { target: { value } });

describe("Meeting follow-up tasks", () => {
  it("lists the tasks as Tasks reports them, with what each belongs to", async () => {
    const done = action({
      id: secondActionId,
      agendaItemId: null,
      decisionId,
      task: {
        availability: "available",
        taskId: otherTaskId,
        title: "Order desks",
        status: "COMPLETED",
        owner: mira,
        dueAt: null,
      },
    });
    const hidden = action({ id: thirdActionId, task: { availability: "unavailable" } });
    const actions = vi.fn<TeamMeetingsClient["actions"]>(async () =>
      actionList({ items: [action(), done, hidden] })
    );
    setup(
      mockClient({
        detail: vi.fn(async () => meetingDetail({ decisions: [decision()], actionCount: 3 })),
        actions,
      })
    );
    const section = await followUps();
    const [open, completed, unavailable] = (await section.findAllByRole("listitem")).map((row) =>
      within(row)
    );
    expect(actions).toHaveBeenCalledWith(meetingId, expect.any(AbortSignal));
    expect(open.getByRole("link", { name: "Book the temp" })).toHaveAttribute(
      "href",
      `/tasks?task=${taskId}`
    );
    expect(open.getByText("Open")).toBeInTheDocument();
    expect(
      open.getByText(`Assigned to Ben · Due ${formatInstant("2027-02-05T16:00:00.000Z", "en")}`)
    ).toBeInTheDocument();
    expect(open.getByText("Agenda item: Budget review")).toBeInTheDocument();

    expect(completed.getByRole("link", { name: "Order desks" })).toHaveAttribute(
      "href",
      `/tasks?task=${otherTaskId}`
    );
    expect(completed.getByText("Done")).toBeInTheDocument();
    expect(completed.getByText("Assigned to Mira (Archived) · No due date")).toBeInTheDocument();
    expect(completed.getByText("Decision: Hire one temp for Friday")).toBeInTheDocument();

    // Someone without access to Tasks learns that a task exists, and nothing about it.
    expect(
      unavailable.getByText(
        "A follow-up task exists. You do not have access to Tasks, so you cannot see it."
      )
    ).toBeInTheDocument();
    expect(unavailable.queryByRole("link")).not.toBeInTheDocument();
    expect(unavailable.getByText("Agenda item: Budget review")).toBeInTheDocument();

    const budget = within(
      screen.getByRole("heading", { name: "Budget review" }).closest("li") as HTMLElement
    );
    expect(budget.getByText("Follow-up tasks: 2")).toBeInTheDocument();
    expect(budget.getByText("Follow-up tasks: 1")).toBeInTheDocument();
  });

  it("creates a task from an agenda item and reads the meeting again for its version", async () => {
    const createAction = vi.fn<TeamMeetingsClient["createAction"]>(async () =>
      actionList({ items: [action()] })
    );
    const detail = vi
      .fn<TeamMeetingsClient["detail"]>()
      .mockResolvedValueOnce(meetingDetail())
      .mockResolvedValueOnce(meetingDetail({ version: 5, actionCount: 1 }));
    const updateItem = vi.fn<TeamMeetingsClient["updateItem"]>(async () =>
      meetingDetail({ version: 6 })
    );
    setup(mockClient({ createAction, detail, updateItem }));
    const section = await followUps();
    expect(await section.findByText("No follow-up tasks yet.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Create task: Budget review" }));
    const form = within(await section.findByRole("form", { name: "Create task" }));
    await waitFor(() => expect(form.getByLabelText("Task title")).toHaveFocus());
    expect(form.getByLabelText("Belongs to")).toHaveValue(`item:${budgetItemId}`);
    // Suggestions are not on the agenda, so a task cannot belong to one.
    expect(
      within(form.getByLabelText("Belongs to"))
        .getAllByRole("option")
        .map((option) => option.textContent)
    ).toEqual(["Choose an agenda item or a decision", "Budget review", "Hiring update"]);
    fireEvent.click(form.getByRole("button", { name: "Create task" }));
    expect(form.getByRole("alert")).toHaveTextContent("Enter a title");
    expect(createAction).not.toHaveBeenCalled();

    fill(form, "Task title", " Book the temp ");
    await form.findByRole("option", { name: "Ben" });
    fill(form, "Assigned to", benId);
    fill(form, "Due (optional)", "2027-02-05T17:00");
    fireEvent.click(form.getByRole("button", { name: "Create task" }));
    expect(await screen.findByText("The task was created in Tasks.")).toBeInTheDocument();
    expect(createAction).toHaveBeenCalledTimes(1);
    const [, body] = createAction.mock.calls[0];
    // Exactly one of the two origins is named.
    expect(body).toEqual({
      title: "Book the temp",
      ownerStaffId: benId,
      dueAt: new Date("2027-02-05T17:00").toISOString(),
      agendaItemId: budgetItemId,
      decisionId: null,
    });
    expect(section.getByRole("link", { name: "Book the temp" })).toBeInTheDocument();
    expect(section.queryByRole("form")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Create task: Budget review" })).toHaveFocus()
    );

    // Linking a task advanced the meeting's version; the next change uses the new one.
    expect(detail).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Mark done: Budget review" }));
    await waitFor(() => expect(updateItem).toHaveBeenCalledTimes(1));
    expect(updateItem.mock.calls[0][2]).toMatchObject({ expectedVersion: 5 });
  });

  it("creates a task from a decision of a closed meeting, without a due date", async () => {
    const createAction = vi.fn<TeamMeetingsClient["createAction"]>(async () =>
      actionList({ items: [action({ agendaItemId: null, decisionId })] })
    );
    setup(mockClient({ detail: vi.fn(async () => closedMeeting()), createAction }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Create task: Hire one temp for Friday" })
    );
    const form = within(await screen.findByRole("form", { name: "Create task" }));
    expect(form.getByLabelText("Belongs to")).toHaveValue(`decision:${decisionId}`);
    fill(form, "Task title", "Book the temp");
    await form.findByRole("option", { name: "Ben" });
    fill(form, "Assigned to", benId);
    fireEvent.click(form.getByRole("button", { name: "Create task" }));
    expect(await screen.findByText("Decision: Hire one temp for Friday")).toBeInTheDocument();
    expect(createAction.mock.calls[0][1]).toEqual({
      title: "Book the temp",
      ownerStaffId: benId,
      dueAt: null,
      agendaItemId: null,
      decisionId,
    });
  });

  it("links an existing task from a pasted address of this app", async () => {
    const linkAction = vi
      .fn<TeamMeetingsClient["linkAction"]>()
      .mockRejectedValueOnce({ status: 400, body: { code: "TeamMeetings:TASK_UNAVAILABLE" } })
      .mockResolvedValueOnce(actionList({ items: [action()] }));
    setup(mockClient({ linkAction }));
    const section = await followUps();
    fireEvent.click(await section.findByRole("button", { name: "Link existing task" }));
    const form = within(section.getByRole("form", { name: "Link existing task" }));
    expect(form.getByLabelText("Task link or ID")).toHaveFocus();
    expect(form.queryByLabelText("Assigned to")).not.toBeInTheDocument();
    fill(form, "Task link or ID", `https://elsewhere.example/tasks?task=${taskId}`);
    fill(form, "Belongs to", `item:${budgetItemId}`);
    fireEvent.click(form.getByRole("button", { name: "Link task" }));
    expect(form.getByRole("alert")).toHaveTextContent("Paste the address or the ID of a task");
    expect(linkAction).not.toHaveBeenCalled();

    fill(form, "Task link or ID", `${window.location.origin}/tasks?task=${taskId}`);
    expect(form.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(form.getByRole("button", { name: "Link task" }));
    expect(await form.findByRole("alert")).toHaveTextContent(
      "This task does not exist or you cannot see it in Tasks."
    );
    // The meeting stays on screen: the refusal is about the task.
    expect(screen.getByRole("heading", { name: "Weekly sync" })).toBeInTheDocument();
    fireEvent.click(form.getByRole("button", { name: "Link task" }));
    expect(await screen.findByText("The task was linked to this meeting.")).toBeInTheDocument();
    expect(linkAction).toHaveBeenLastCalledWith(
      meetingId,
      { taskId, agendaItemId: budgetItemId, decisionId: null },
      expect.any(String)
    );
    // The refused attempt was never applied, so its retry may reuse the key.
    expect(linkAction.mock.calls[1][2]).toBe(linkAction.mock.calls[0][2]);
    expect(section.getByRole("link", { name: "Book the temp" })).toBeInTheDocument();
    await waitFor(() =>
      expect(section.getByRole("button", { name: "Link existing task" })).toHaveFocus()
    );
  });

  it("keeps the meeting open when Tasks refuses a link", async () => {
    const linkAction = vi.fn<TeamMeetingsClient["linkAction"]>().mockRejectedValueOnce({
      status: 409,
      body: { code: "TeamMeetings:TASK_LINK_REFUSED" },
    });
    setup(mockClient({ linkAction }));
    const section = await followUps();
    fireEvent.click(await section.findByRole("button", { name: "Link existing task" }));
    const form = within(section.getByRole("form", { name: "Link existing task" }));
    fill(form, "Task link or ID", taskId);
    fill(form, "Belongs to", `item:${budgetItemId}`);
    fireEvent.click(form.getByRole("button", { name: "Link task" }));
    expect(await form.findByRole("alert")).toHaveTextContent("Tasks did not accept the link.");
    // Nothing about the meeting is out of date.
    expect(form.queryByRole("button", { name: "Reload" })).not.toBeInTheDocument();
  });

  it("says when a task is already linked and reads the list again", async () => {
    const linkAction = vi.fn<TeamMeetingsClient["linkAction"]>().mockRejectedValueOnce({
      status: 409,
      body: { code: "TeamMeetings:ACTION_ALREADY_LINKED" },
    });
    const actions = vi
      .fn<TeamMeetingsClient["actions"]>()
      .mockResolvedValueOnce(actionList())
      .mockResolvedValueOnce(actionList({ items: [action()] }));
    setup(mockClient({ linkAction, actions }));
    const section = await followUps();
    fireEvent.click(await section.findByRole("button", { name: "Link existing task" }));
    const form = within(section.getByRole("form", { name: "Link existing task" }));
    fill(form, "Task link or ID", taskId);
    fill(form, "Belongs to", `item:${budgetItemId}`);
    fireEvent.click(form.getByRole("button", { name: "Link task" }));
    expect(await form.findByRole("alert")).toHaveTextContent(
      "This task is already linked to this meeting."
    );
    expect(form.queryByRole("button", { name: "Reload" })).not.toBeInTheDocument();
    expect(await section.findByRole("link", { name: "Book the temp" })).toBeInTheDocument();
    expect(actions).toHaveBeenCalledTimes(2);
  });

  it("offers nothing to create or link without access to Tasks", async () => {
    const hidden = action({ task: { availability: "unavailable" } });
    setup(
      mockClient({
        detail: vi.fn(async () => participantView({ decisions: [decision()], actionCount: 1 })),
        actions: vi.fn(async () =>
          actionList({ items: [hidden], access: { canCreate: false, canLink: false } })
        ),
      })
    );
    const section = await followUps();
    expect(
      await section.findByText("Creating follow-up tasks needs access to Tasks.")
    ).toBeInTheDocument();
    expect(section.getByText(/A follow-up task exists/)).toBeInTheDocument();
    expect(createButtons()).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Link existing task" })).not.toBeInTheDocument();
    // Recording decisions does not depend on Tasks.
    expect(screen.getByRole("button", { name: "Record decision: Budget review" })).toBeEnabled();
  });

  it("offers only linking to someone who may not manage tasks", async () => {
    setup(
      mockClient({
        actions: vi.fn(async () => actionList({ access: { canCreate: false, canLink: true } })),
      })
    );
    const section = await followUps();
    expect(await section.findByRole("button", { name: "Link existing task" })).toBeEnabled();
    expect(section.getByText(/Creating a new task needs permission to manage tasks/)).toBeVisible();
    expect(createButtons()).toHaveLength(0);
  });

  it("keeps the meeting on screen when Tasks refuses to create a task", async () => {
    const createAction = vi.fn<TeamMeetingsClient["createAction"]>().mockRejectedValueOnce({
      status: 403,
      body: { code: "TeamMeetings:TASKS_UNAVAILABLE" },
    });
    const actions = vi
      .fn<TeamMeetingsClient["actions"]>()
      .mockResolvedValueOnce(actionList())
      .mockResolvedValueOnce(actionList({ access: { canCreate: false, canLink: false } }));
    setup(mockClient({ createAction, actions }));
    const section = await followUps();
    fireEvent.click(await section.findByRole("button", { name: "Create task" }));
    const form = within(section.getByRole("form", { name: "Create task" }));
    fill(form, "Task title", "Book the temp");
    fill(form, "Belongs to", `item:${budgetItemId}`);
    await form.findByRole("option", { name: "Ben" });
    fill(form, "Assigned to", benId);
    fireEvent.click(form.getByRole("button", { name: "Create task" }));
    expect(await section.findByRole("alert")).toHaveTextContent(
      "you need access to Tasks and permission to manage tasks"
    );
    expect(screen.getByRole("heading", { name: "Weekly sync" })).toBeInTheDocument();
    // What Tasks allows is read again, and the form goes with the permission.
    await waitFor(() => expect(section.queryByRole("form")).not.toBeInTheDocument());
    expect(createButtons()).toHaveLength(0);
    expect(section.getByRole("alert")).toHaveTextContent("Nothing was created.");
  });

  it("retries a failed load of the tasks without touching the meeting", async () => {
    const actions = vi
      .fn<TeamMeetingsClient["actions"]>()
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValueOnce(actionList({ items: [action()] }));
    const detail = vi.fn<TeamMeetingsClient["detail"]>(async () => meetingDetail());
    setup(mockClient({ actions, detail }));
    const section = await followUps();
    expect(await section.findByRole("alert")).toHaveTextContent(
      "Could not load the follow-up tasks."
    );
    expect(screen.getByRole("button", { name: "Record decision: Budget review" })).toBeEnabled();
    expect(createButtons()).toHaveLength(0);
    fireEvent.click(section.getByRole("button", { name: "Retry" }));
    expect(await section.findByRole("link", { name: "Book the temp" })).toBeInTheDocument();
    expect(detail).toHaveBeenCalledTimes(1);
  });

  it("names the tasks and the missing access in German", async () => {
    setup(
      mockClient({
        actions: vi.fn(async () =>
          actionList({ items: [action()], access: { canCreate: false, canLink: false } })
        ),
      }),
      "de"
    );
    const section = within(await screen.findByRole("region", { name: "Folgeaufgaben" }));
    expect(await section.findByText("Offen")).toBeInTheDocument();
    expect(section.getByText(/^Verantwortlich: Ben · Fällig am /)).toBeInTheDocument();
    expect(section.getByText("Tagesordnungspunkt: Budget review")).toBeInTheDocument();
    expect(
      section.getByText("Um Folgeaufgaben anzulegen, brauchen Sie Zugriff auf Aufgaben.")
    ).toBeInTheDocument();
  });
});

describe("parseTaskLink", () => {
  it("accepts a task id or the address of the task in this app", () => {
    expect(parseTaskLink(` ${taskId} `)).toBe(taskId);
    expect(parseTaskLink(`${window.location.origin}/tasks?task=${taskId}`)).toBe(taskId);
    expect(parseTaskLink(`/tasks/?task=${taskId}&workspaceId=w1`)).toBe(taskId);
  });

  it("refuses other sites, other pages and anything that is not a task id", () => {
    expect(parseTaskLink(`https://elsewhere.example/tasks?task=${taskId}`)).toBeNull();
    expect(parseTaskLink(`/team-meetings/${taskId}`)).toBeNull();
    expect(parseTaskLink("/tasks")).toBeNull();
    expect(parseTaskLink("book the temp")).toBeNull();
    expect(parseTaskLink("")).toBeNull();
  });
});
