import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { TeamMeetingDetail } from "@corely/contracts";
import { MeetingDetail } from "./meeting-detail";
import {
  action,
  actionList,
  agendaItem,
  benId,
  budgetItemId,
  closedMeeting,
  decision,
  meetingDetail,
  meetingId,
  minutesDraft,
  mockClient,
  organizerAccess,
  participantView,
  previousMeetingId,
  taskId,
} from "./team-meetings-fixtures";
import type { TeamMeetingsClient } from "./team-meetings-client";
import { formatInstant } from "./team-meetings-copy";

const parkingItemId = "4c1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";

function setup(client: TeamMeetingsClient, locale = "en") {
  render(
    <MemoryRouter initialEntries={[`/team-meetings/${meetingId}`]}>
      <MeetingDetail client={client} meetingId={meetingId} locale={locale} />
    </MemoryRouter>
  );
}
/** The open meeting of a series, in a workspace where assistance is switched on. */
const assisted = (overrides: Partial<TeamMeetingDetail> = {}) =>
  meetingDetail({
    previousMeetingId,
    access: { ...organizerAccess, assistance: true },
    ...overrides,
  });
const drafts = async () =>
  within(await screen.findByRole("region", { name: "Drafts from assistance" }));
const agendaPanel = () => screen.findByRole("group", { name: "Draft agenda — not saved" });
const minutesPanel = () =>
  screen.findByRole("group", { name: "Draft decisions and tasks — not saved" });
/** Every request that would write to the meeting or to Tasks. */
const writes = (client: TeamMeetingsClient) =>
  [client.addItem, client.updateItem, client.recordDecision, client.createAction].map((call) =>
    vi.mocked(call)
  );

describe("Drafts from assistance", () => {
  it("offers no drafts while assistance is off, and the manual flow is complete", async () => {
    const client = mockClient({
      detail: vi.fn(async () => meetingDetail({ previousMeetingId })),
    });
    setup(client);
    await screen.findByRole("heading", { name: "Weekly sync" });
    await screen.findByText("No follow-up tasks yet.");
    expect(screen.queryByRole("region", { name: "Drafts from assistance" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Draft/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Unconfirmed")).not.toBeInTheDocument();
    // Everything a draft could suggest is entered by hand with the usual controls.
    for (const name of [
      "Add item",
      "Record decision: Budget review",
      "Create task: Budget review",
      "Create task",
      "Link existing task",
    ]) {
      expect(screen.getByRole("button", { name })).toBeEnabled();
    }
    expect(client.draftAgenda).not.toHaveBeenCalled();
    expect(client.draftMinutes).not.toHaveBeenCalled();
  });

  it("offers no drafts on a closed meeting", async () => {
    setup(
      mockClient({
        detail: vi.fn(async () =>
          closedMeeting({
            previousMeetingId,
            access: { ...closedMeeting().access, assistance: true },
          })
        ),
      })
    );
    await screen.findByRole("heading", { name: "Weekly sync" });
    expect(screen.queryByRole("region", { name: "Drafts from assistance" })).toBeNull();
  });

  it("drafts an agenda only for a meeting that continues another one", async () => {
    setup(mockClient({ detail: vi.fn(async () => assisted({ previousMeetingId: null })) }));
    const section = await drafts();
    expect(section.queryByRole("button", { name: "Draft agenda" })).not.toBeInTheDocument();
    expect(section.getByRole("button", { name: "Draft decisions and tasks" })).toBeEnabled();
  });

  it("shows a drafted agenda as unconfirmed entries with their source and saves nothing", async () => {
    const client = mockClient({ detail: vi.fn(async () => assisted()) });
    setup(client);
    const section = await drafts();
    expect(section.getByText(/Nothing is saved until you add an entry yourself/)).toBeVisible();
    fireEvent.click(section.getByRole("button", { name: "Draft agenda" }));
    const panel = await agendaPanel();
    expect(client.draftAgenda).toHaveBeenCalledWith(meetingId, expect.any(AbortSignal));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Draft agenda — not saved" })).toHaveFocus()
    );
    expect(
      within(panel).getByText(
        new RegExp(`Drafted ${formatInstant("2027-02-01T08:30:00.000Z", "en")}`)
      )
    ).toBeInTheDocument();
    expect(within(panel).getByRole("link", { name: "Previous meeting" })).toHaveAttribute(
      "href",
      `/team-meetings/${previousMeetingId}`
    );
    const [parking, booking] = within(panel).getAllByRole("listitem");
    expect(within(parking).getByText("Unconfirmed")).toBeInTheDocument();
    expect(within(parking).getByText("Parking permits")).toBeInTheDocument();
    expect(within(parking).getByText("Carried over from last week")).toBeInTheDocument();
    expect(
      within(parking).getByText("From the unfinished agenda item: “Parking”")
    ).toBeInTheDocument();
    expect(within(booking).getByText("Unconfirmed")).toBeInTheDocument();
    expect(
      within(booking).getByText("From the open follow-up task: “Book the temp”")
    ).toBeInTheDocument();
    // The draft is separate from the agenda, which still has its three items.
    expect(
      within(screen.getByRole("region", { name: "Agenda" })).queryByText("Parking permits")
    ).not.toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("button", { name: "Discard: Parking permits" }));
    await waitFor(() => expect(within(panel).getAllByRole("listitem")).toHaveLength(1));
    fireEvent.click(within(panel).getByRole("button", { name: "Close draft" }));
    await waitFor(() => expect(screen.queryByText("Unconfirmed")).not.toBeInTheDocument());
    expect(section.getByRole("button", { name: "Draft agenda" })).toHaveFocus();
    for (const write of writes(client)) {
      expect(write).not.toHaveBeenCalled();
    }
  });

  it("adds a drafted item only on request, through the normal request for adding an item", async () => {
    const addItem = vi.fn<TeamMeetingsClient["addItem"]>(async () =>
      assisted({
        version: 5,
        agenda: [...assisted().agenda, agendaItem({ id: parkingItemId, title: "Parking permits" })],
      })
    );
    const client = mockClient({ detail: vi.fn(async () => assisted()), addItem });
    setup(client);
    fireEvent.click((await drafts()).getByRole("button", { name: "Draft agenda" }));
    const panel = await agendaPanel();
    expect(addItem).not.toHaveBeenCalled();
    fireEvent.click(within(panel).getByRole("button", { name: "Add to agenda: Parking permits" }));
    await waitFor(() =>
      expect(addItem).toHaveBeenCalledWith(
        meetingId,
        {
          title: "Parking permits",
          ownerStaffId: null,
          notes: "Carried over from last week",
          link: null,
        },
        expect.any(String)
      )
    );
    // The entry left the draft and is on the agenda; the other one is still only a draft.
    await waitFor(() => expect(within(panel).getAllByRole("listitem")).toHaveLength(1));
    expect(
      within(screen.getByRole("region", { name: "Agenda" })).getByRole("heading", {
        name: "Parking permits",
      })
    ).toBeInTheDocument();
    expect(within(panel).getByText("Status of the temp booking")).toBeInTheDocument();
    expect(addItem).toHaveBeenCalledTimes(1);
    expect(client.updateItem).not.toHaveBeenCalled();
  });

  it("keeps the entry and says why when the normal checks refuse it", async () => {
    const addItem = vi
      .fn<TeamMeetingsClient["addItem"]>()
      .mockRejectedValueOnce({ status: 400, body: { code: "TeamMeetings:AGENDA_LIMIT_EXCEEDED" } })
      .mockRejectedValueOnce({ status: 403, body: { code: "TeamMeetings:NOT_ALLOWED" } });
    setup(mockClient({ detail: vi.fn(async () => assisted()), addItem }));
    const section = await drafts();
    fireEvent.click(section.getByRole("button", { name: "Draft agenda" }));
    const panel = await agendaPanel();
    const add = () =>
      fireEvent.click(
        within(panel).getByRole("button", { name: "Add to agenda: Parking permits" })
      );
    add();
    expect(await section.findByRole("alert")).toHaveTextContent("An agenda has at most 50 items.");
    expect(within(panel).getAllByRole("listitem")).toHaveLength(2);
    add();
    await waitFor(() =>
      expect(section.getByRole("alert")).toHaveTextContent("You can no longer make this change.")
    );
    expect(section.getByRole("button", { name: "Reload" })).toBeEnabled();
    expect(within(panel).getByText("Parking permits")).toBeInTheDocument();
  });

  it("lets a participant suggest a drafted item instead of adding it", async () => {
    const addItem = vi.fn<TeamMeetingsClient["addItem"]>(async () => participantView());
    setup(
      mockClient({
        detail: vi.fn(async () =>
          participantView({
            previousMeetingId,
            access: { ...participantView().access, assistance: true },
          })
        ),
        addItem,
      })
    );
    fireEvent.click((await drafts()).getByRole("button", { name: "Draft agenda" }));
    const panel = await agendaPanel();
    expect(within(panel).queryByRole("button", { name: /^Add to agenda/ })).toBeNull();
    fireEvent.click(
      within(panel).getByRole("button", {
        name: "Suggest for the agenda: Status of the temp booking",
      })
    );
    await waitFor(() =>
      expect(addItem).toHaveBeenCalledWith(
        meetingId,
        { title: "Status of the temp booking", ownerStaffId: null, notes: null, link: null },
        expect.any(String)
      )
    );
  });

  it("drafts decisions and tasks with the note each quotes, and records a decision on request", async () => {
    const recordDecision = vi.fn<TeamMeetingsClient["recordDecision"]>(async () =>
      assisted({ version: 5, decisions: [decision({ text: "Review the numbers monthly" })] })
    );
    const client = mockClient({ detail: vi.fn(async () => assisted()), recordDecision });
    setup(client);
    fireEvent.click((await drafts()).getByRole("button", { name: "Draft decisions and tasks" }));
    const panel = await minutesPanel();
    expect(client.draftMinutes).toHaveBeenCalledWith(meetingId, expect.any(AbortSignal));
    const [drafted] = within(within(panel).getByRole("list", { name: "Decisions" })).getAllByRole(
      "listitem"
    );
    const [task] = within(
      within(panel).getByRole("list", { name: "Follow-up tasks" })
    ).getAllByRole("listitem");
    const source = "From the notes on “Budget review”: “Bring the first quarter numbers”";
    expect(within(drafted).getByText("Unconfirmed")).toBeInTheDocument();
    expect(within(drafted).getByText("Review the numbers monthly")).toBeInTheDocument();
    expect(within(drafted).getByText(source)).toBeInTheDocument();
    expect(within(task).getByText("Unconfirmed")).toBeInTheDocument();
    expect(within(task).getByText("Collect the numbers")).toBeInTheDocument();
    expect(within(task).getByText(source)).toBeInTheDocument();
    expect(within(panel).getByText(/has no assignee and no due date/)).toBeInTheDocument();
    for (const write of writes(client)) {
      expect(write).not.toHaveBeenCalled();
    }

    fireEvent.click(
      within(drafted).getByRole("button", {
        name: "Record as decision: Review the numbers monthly",
      })
    );
    await waitFor(() =>
      expect(recordDecision).toHaveBeenCalledWith(
        meetingId,
        { agendaItemId: budgetItemId, text: "Review the numbers monthly" },
        expect.any(String)
      )
    );
    await waitFor(() =>
      expect(within(panel).queryByRole("list", { name: "Decisions" })).not.toBeInTheDocument()
    );
    // It is now a decision of the agenda item; the drafted task is still only a draft.
    expect(
      within(screen.getByRole("list", { name: "Decisions: Budget review" })).getByText(
        "Review the numbers monthly"
      )
    ).toBeInTheDocument();
    expect(within(panel).getByText("Collect the numbers")).toBeInTheDocument();
    expect(client.createAction).not.toHaveBeenCalled();
  });

  it("turns a drafted task into a task only through the normal task form", async () => {
    const createAction = vi.fn<TeamMeetingsClient["createAction"]>(async () =>
      actionList({
        items: [
          action({
            task: {
              availability: "available",
              taskId,
              title: "Collect the Q1 numbers",
              status: "OPEN",
              owner: { staffId: benId, displayName: "Ben", archived: false },
              dueAt: null,
            },
          }),
        ],
      })
    );
    const only = { ...minutesDraft(), decisions: [] };
    const client = mockClient({
      detail: vi.fn(async () => assisted()),
      draftMinutes: vi.fn(async () => only),
      createAction,
    });
    setup(client);
    fireEvent.click((await drafts()).getByRole("button", { name: "Draft decisions and tasks" }));
    const panel = await minutesPanel();
    const createFromDraft = () =>
      fireEvent.click(
        within(panel).getByRole("button", { name: "Create task: Collect the numbers" })
      );
    createFromDraft();
    const form = () => within(screen.getByRole("form", { name: "Create task" }));
    // The normal form, with the title filled in and the rest left to the person.
    await waitFor(() => expect(form().getByLabelText("Task title")).toHaveFocus());
    expect(form().getByLabelText("Task title")).toHaveValue("Collect the numbers");
    expect(form().getByLabelText("Belongs to")).toHaveValue(`item:${budgetItemId}`);
    expect(form().getByLabelText("Assigned to")).toHaveValue("");
    expect(form().getByLabelText("Due (optional)")).toHaveValue("");
    expect(createAction).not.toHaveBeenCalled();

    // Cancelling saves nothing and leaves the entry in the draft.
    fireEvent.click(form().getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("form")).not.toBeInTheDocument());
    expect(within(panel).getByText("Collect the numbers")).toBeInTheDocument();
    expect(createAction).not.toHaveBeenCalled();

    createFromDraft();
    await waitFor(() => expect(form().getByLabelText("Task title")).toHaveFocus());
    // Without an assignee the normal validation refuses the task.
    fireEvent.click(form().getByRole("button", { name: "Create task" }));
    expect(form().getByRole("alert")).toHaveTextContent("Enter a title");
    fireEvent.change(form().getByLabelText("Task title"), {
      target: { value: "Collect the Q1 numbers" },
    });
    await form().findByRole("option", { name: "Ben" });
    fireEvent.change(form().getByLabelText("Assigned to"), { target: { value: benId } });
    fireEvent.click(form().getByRole("button", { name: "Create task" }));
    await waitFor(() =>
      expect(createAction).toHaveBeenCalledWith(
        meetingId,
        {
          title: "Collect the Q1 numbers",
          ownerStaffId: benId,
          dueAt: null,
          agendaItemId: budgetItemId,
          decisionId: null,
        },
        expect.any(String)
      )
    );
    // It was the last entry, so the draft is closed.
    await waitFor(() => expect(screen.queryByText("Unconfirmed")).not.toBeInTheDocument());
    expect(createAction).toHaveBeenCalledTimes(1);
  });

  it("keeps a new draft whole when a task form from an earlier draft is saved", async () => {
    const first = { ...minutesDraft(), decisions: [] };
    const second = {
      ...first,
      actions: first.actions.map((entry) => ({ ...entry, title: "Something else" })),
    };
    const draftMinutes = vi
      .fn<TeamMeetingsClient["draftMinutes"]>()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    const createAction = vi.fn<TeamMeetingsClient["createAction"]>(async () => actionList());
    setup(mockClient({ detail: vi.fn(async () => assisted()), draftMinutes, createAction }));
    fireEvent.click((await drafts()).getByRole("button", { name: "Draft decisions and tasks" }));
    fireEvent.click(
      within(await minutesPanel()).getByRole("button", { name: "Create task: Collect the numbers" })
    );
    const form = within(await screen.findByRole("form", { name: "Create task" }));
    // The form stays open while the draft it came from is discarded and a new one is made.
    fireEvent.click(within(await minutesPanel()).getByRole("button", { name: "Close draft" }));
    fireEvent.click((await drafts()).getByRole("button", { name: "Draft decisions and tasks" }));
    expect(await screen.findByText("Something else")).toBeInTheDocument();
    await form.findByRole("option", { name: "Ben" });
    fireEvent.change(form.getByLabelText("Assigned to"), { target: { value: benId } });
    fireEvent.click(form.getByRole("button", { name: "Create task" }));
    await waitFor(() => expect(screen.queryByRole("form")).not.toBeInTheDocument());
    expect(createAction).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Something else")).toBeInTheDocument();
  });

  it("shows a drafted task without a way to create it when Tasks does not allow it", async () => {
    setup(
      mockClient({
        detail: vi.fn(async () => assisted()),
        actions: vi.fn(async () => actionList({ access: { canCreate: false, canLink: false } })),
      })
    );
    fireEvent.click((await drafts()).getByRole("button", { name: "Draft decisions and tasks" }));
    const panel = await minutesPanel();
    expect(within(panel).getByText("Collect the numbers")).toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: /^Create task/ })).toBeNull();
    expect(
      within(panel).getByText("Creating follow-up tasks needs access to Tasks.")
    ).toBeInTheDocument();
    expect(
      within(panel).getByRole("button", { name: "Record as decision: Review the numbers monthly" })
    ).toBeEnabled();
  });

  it("says plainly when there is nothing to draft from", async () => {
    const client = mockClient({
      detail: vi.fn(async () => assisted()),
      draftAgenda: vi.fn(async () => ({ status: "insufficient" as const })),
      draftMinutes: vi.fn(async () => ({ status: "insufficient" as const })),
    });
    setup(client);
    const section = await drafts();
    fireEvent.click(section.getByRole("button", { name: "Draft agenda" }));
    expect(
      await section.findByText(
        "Nothing to draft from yet. A draft needs unfinished agenda items or open follow-up tasks in the previous meeting."
      )
    ).toHaveAttribute("role", "status");
    fireEvent.click(section.getByRole("button", { name: "Draft decisions and tasks" }));
    expect(
      await section.findByText(
        "Nothing to draft from yet. A draft needs notes on the agenda items of this meeting."
      )
    ).toHaveAttribute("role", "status");
    // A note, not an error, and the way to ask again stays.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("Unconfirmed")).not.toBeInTheDocument();
    expect(section.getByRole("button", { name: "Draft agenda" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Add item" })).toBeEnabled();
  });

  it("points to manual entry when assistance is unavailable or the request fails", async () => {
    const draftMinutes = vi
      .fn<TeamMeetingsClient["draftMinutes"]>()
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValueOnce(minutesDraft());
    const client = mockClient({
      detail: vi.fn(async () => assisted()),
      draftAgenda: vi.fn(async () => ({ status: "unavailable" as const })),
      draftMinutes,
    });
    setup(client);
    const section = await drafts();
    const unavailable = "Assistance is not available right now. You can enter everything by hand.";
    fireEvent.click(section.getByRole("button", { name: "Draft agenda" }));
    expect(await section.findByText(unavailable)).toHaveAttribute("role", "status");
    fireEvent.click(section.getByRole("button", { name: "Draft decisions and tasks" }));
    await waitFor(() => expect(section.getAllByText(unavailable)).toHaveLength(2));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Record decision: Budget review" })).toBeEnabled();
    // Asking again is possible and replaces the note.
    fireEvent.click(section.getByRole("button", { name: "Draft decisions and tasks" }));
    expect(await minutesPanel()).toBeInTheDocument();
    expect(section.getAllByText(unavailable)).toHaveLength(1);
  });

  it("shows the meeting as it is now when it was closed before the draft", async () => {
    const detail = vi
      .fn<TeamMeetingsClient["detail"]>()
      .mockResolvedValueOnce(assisted())
      .mockResolvedValueOnce(closedMeeting());
    setup(
      mockClient({
        detail,
        draftAgenda: vi.fn(async () =>
          Promise.reject({ status: 409, body: { code: "TeamMeetings:MEETING_CLOSED" } })
        ),
      })
    );
    fireEvent.click((await drafts()).getByRole("button", { name: "Draft agenda" }));
    expect(await screen.findByText(/Closed on/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Drafts from assistance" })).toBeNull();
  });

  it("marks a drafted agenda as unconfirmed in German", async () => {
    setup(mockClient({ detail: vi.fn(async () => assisted()) }), "de");
    fireEvent.click(await screen.findByRole("button", { name: "Tagesordnung entwerfen" }));
    const panel = await screen.findByRole("group", {
      name: "Entwurf der Tagesordnung – nicht gespeichert",
    });
    expect(within(panel).getAllByText("Unbestätigt")).toHaveLength(2);
    expect(
      within(panel).getByText("Aus dem unerledigten Tagesordnungspunkt: „Parking“")
    ).toBeInTheDocument();
    expect(
      within(panel).getByRole("button", { name: "In die Tagesordnung übernehmen: Parking permits" })
    ).toBeEnabled();
  });

  it("marks drafted decisions and tasks as unconfirmed in Vietnamese", async () => {
    setup(mockClient({ detail: vi.fn(async () => assisted()) }), "vi");
    fireEvent.click(
      await screen.findByRole("button", { name: "Soạn nháp quyết định và công việc" })
    );
    const panel = await screen.findByRole("group", {
      name: "Bản nháp quyết định và công việc — chưa lưu",
    });
    expect(within(panel).getAllByText("Chưa xác nhận")).toHaveLength(2);
    expect(
      within(panel).getByRole("button", {
        name: "Ghi thành quyết định: Review the numbers monthly",
      })
    ).toBeEnabled();
  });
});
