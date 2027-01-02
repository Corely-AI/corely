import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { MeetingDetail } from "./meeting-detail";
import { decisionThreads } from "./meeting-decisions";
import {
  action,
  actionList,
  ben,
  budgetItemId,
  closedMeeting,
  correction,
  correctionId,
  decision,
  decisionId,
  hiringItemId,
  lena,
  meetingDetail,
  meetingId,
  mockClient,
  participantView,
} from "./team-meetings-fixtures";
import type { TeamMeetingsClient } from "./team-meetings-client";
import { formatInstant } from "./team-meetings-copy";

const hiringDecisionId = "3d1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
const secondCorrectionId = "4d1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";

function setup(client: TeamMeetingsClient, locale = "en") {
  render(
    <MemoryRouter initialEntries={[`/team-meetings/${meetingId}`]}>
      <Routes>
        <Route
          path={`/team-meetings/${meetingId}`}
          element={<MeetingDetail client={client} meetingId={meetingId} locale={locale} />}
        />
        <Route path="/team-meetings" element={<p>Meeting list opened</p>} />
      </Routes>
    </MemoryRouter>
  );
}
/** The agenda item with this title, once the meeting is on screen. */
async function item(title: string) {
  const heading = await screen.findByRole("heading", { name: title, level: 3 });
  return within(heading.closest("li") as HTMLElement);
}
const button = (name: string) => screen.queryByRole("button", { name });
/** Resolves once no decision form is open; a form's text field holds the text it saved. */
const formClosed = () => waitFor(() => expect(screen.queryByRole("form")).not.toBeInTheDocument());
const stale = { status: 409, body: { code: "TeamMeetings:STALE_VERSION" } };
const closed = { status: 409, body: { code: "TeamMeetings:MEETING_CLOSED" } };
const withDecision = () => meetingDetail({ decisions: [decision()] });

describe("Meeting decisions", () => {
  it("shows each decision under its agenda item with who recorded it and when", async () => {
    const hiring = decision({
      id: hiringDecisionId,
      agendaItemId: hiringItemId,
      text: "Keep the role open",
      recordedBy: null,
      updatedAt: "2027-02-01T09:40:00.000Z",
    });
    setup(
      mockClient({
        detail: vi.fn(async () => meetingDetail({ decisions: [decision(), hiring] })),
      })
    );
    const budget = within(
      (await item("Budget review")).getByRole("list", { name: "Decisions: Budget review" })
    );
    expect(budget.getByText("Hire one temp for Friday")).toBeInTheDocument();
    expect(budget.getByText(/Recorded by Ben/)).toHaveTextContent(
      formatInstant("2027-02-01T09:20:00.000Z", "en")
    );
    expect(budget.queryByText("Keep the role open")).not.toBeInTheDocument();
    expect(budget.queryByText(/Last changed/)).not.toBeInTheDocument();

    const second = await item("Hiring update");
    expect(second.getByText("Keep the role open")).toBeInTheDocument();
    expect(second.getByText(/Recorded by a meeting manager/)).toHaveTextContent(
      `Last changed: ${formatInstant("2027-02-01T09:40:00.000Z", "en")}`
    );
    // A suggestion is not on the agenda yet, so nothing is decided about it.
    expect(button("Record decision: Office move")).not.toBeInTheDocument();
    expect(button("Record decision: Hiring update")).toBeEnabled();
  });

  it("records a decision about an agenda item", async () => {
    const recordDecision = vi.fn<TeamMeetingsClient["recordDecision"]>(async () =>
      meetingDetail({ version: 5, decisions: [decision()] })
    );
    setup(mockClient({ recordDecision }));
    fireEvent.click(await screen.findByRole("button", { name: "Record decision: Budget review" }));
    const form = within(screen.getByRole("form", { name: "Record decision: Budget review" }));
    expect(form.getByLabelText("Decision")).toHaveFocus();
    expect(form.getByText(/can be changed until the meeting is closed/)).toBeInTheDocument();
    fireEvent.click(form.getByRole("button", { name: "Record decision" }));
    expect(form.getByRole("alert")).toHaveTextContent("Enter what was decided.");
    expect(recordDecision).not.toHaveBeenCalled();

    fireEvent.change(form.getByLabelText("Decision"), {
      target: { value: " Hire one temp for Friday " },
    });
    fireEvent.click(form.getByRole("button", { name: "Record decision" }));
    await formClosed();
    expect(screen.getByText("Hire one temp for Friday")).toBeInTheDocument();
    expect(recordDecision).toHaveBeenCalledWith(
      meetingId,
      { agendaItemId: budgetItemId, text: "Hire one temp for Friday" },
      expect.any(String)
    );
    expect(screen.getByText("Saved.")).toBeInTheDocument();
    await waitFor(() => expect(button("Record decision: Budget review")).toHaveFocus());
  });

  it("lets a participant record decisions and edit only the ones the API allows", async () => {
    const own = decision({ id: hiringDecisionId, text: "Ask two agencies", canEdit: true });
    setup(
      mockClient({
        detail: vi.fn(async () =>
          participantView({ decisions: [decision({ recordedBy: lena, canEdit: false }), own] })
        ),
      })
    );
    await item("Budget review");
    expect(button("Record decision: Budget review")).toBeEnabled();
    expect(button("Edit decision: Ask two agencies")).toBeEnabled();
    expect(button("Edit decision: Hire one temp for Friday")).not.toBeInTheDocument();
    for (const name of ["Close meeting", "Delete meeting", "Add correction: Ask two agencies"]) {
      expect(button(name)).not.toBeInTheDocument();
    }
  });

  it("edits a decision in place and keeps the text through a stale-version reload", async () => {
    const updateDecision = vi
      .fn<TeamMeetingsClient["updateDecision"]>()
      .mockRejectedValueOnce(stale)
      .mockResolvedValueOnce(
        meetingDetail({ version: 8, decisions: [decision({ text: "Hire two temps" })] })
      );
    const detail = vi
      .fn<TeamMeetingsClient["detail"]>()
      .mockResolvedValueOnce(withDecision())
      .mockResolvedValueOnce(
        meetingDetail({ version: 7, title: "Weekly sync (moved)", decisions: [decision()] })
      );
    setup(mockClient({ updateDecision, detail }));
    const edit = "Edit decision: Hire one temp for Friday";
    fireEvent.click(await screen.findByRole("button", { name: edit }));
    const form = () => within(screen.getByRole("form", { name: "Edit decision: Budget review" }));
    expect(form().getByLabelText("Decision")).toHaveValue("Hire one temp for Friday");
    // Nothing changed: the form closes without a request.
    fireEvent.click(form().getByRole("button", { name: "Save decision" }));
    expect(screen.queryByRole("form", { name: /Edit decision/ })).not.toBeInTheDocument();
    expect(updateDecision).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: edit }));
    fireEvent.change(form().getByLabelText("Decision"), { target: { value: "Hire two temps" } });
    fireEvent.click(form().getByRole("button", { name: "Save decision" }));
    expect(await form().findByRole("alert")).toHaveTextContent("Someone else changed this meeting");
    expect(updateDecision.mock.calls[0].slice(0, 3)).toEqual([
      meetingId,
      decisionId,
      { text: "Hire two temps", expectedVersion: 4 },
    ]);

    fireEvent.click(form().getByRole("button", { name: "Reload" }));
    expect(await screen.findByRole("heading", { name: "Weekly sync (moved)" })).toBeInTheDocument();
    expect(form().getByLabelText("Decision")).toHaveValue("Hire two temps");
    fireEvent.click(form().getByRole("button", { name: "Save decision" }));
    await formClosed();
    expect(screen.getByText("Hire two temps")).toBeInTheDocument();
    expect(updateDecision.mock.calls[1][2]).toEqual({ text: "Hire two temps", expectedVersion: 7 });
    expect(updateDecision.mock.calls[1][3]).not.toBe(updateDecision.mock.calls[0][3]);
  });

  it("keeps an item with decisions or follow-up tasks on the agenda", async () => {
    const removeItem = vi.fn<TeamMeetingsClient["removeItem"]>().mockRejectedValueOnce({
      status: 409,
      body: { code: "TeamMeetings:AGENDA_ITEM_HAS_RECORDS" },
    });
    setup(
      mockClient({
        detail: vi.fn(async () => withDecision()),
        actions: vi.fn(async () => actionList({ items: [action({ agendaItemId: hiringItemId })] })),
        removeItem,
      })
    );
    const budget = await item("Budget review");
    expect(budget.getByText(/stays on the agenda/)).toBeInTheDocument();
    expect(button("Remove: Budget review")).not.toBeInTheDocument();
    await waitFor(() => expect(button("Remove: Hiring update")).not.toBeInTheDocument());
    expect(button("Edit: Budget review")).toBeEnabled();

    // Someone else recorded something about the last item in the meantime.
    fireEvent.click(screen.getByRole("button", { name: "Remove: Office move" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Remove" })
    );
    const agenda = within(screen.getByRole("region", { name: "Agenda" }));
    expect(await agenda.findByRole("alert")).toHaveTextContent(
      "This item has decisions or follow-up tasks, so it stays on the agenda."
    );
    expect(agenda.getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });
});

describe("Closing a meeting", () => {
  it("closes only after a confirmation that says the record becomes final", async () => {
    const close = vi.fn<TeamMeetingsClient["close"]>(async () => closedMeeting());
    setup(mockClient({ detail: vi.fn(async () => withDecision()), close }));
    fireEvent.click(await screen.findByRole("button", { name: "Close meeting" }));
    const dialog = within(screen.getByRole("alertdialog", { name: "Close this meeting?" }));
    expect(dialog.getByText(/can no longer be changed/)).toHaveTextContent(
      "Closing cannot be undone. A correction to a decision is then added as a new entry"
    );
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Close meeting" }));
    expect(await screen.findByText("The meeting is closed.")).toBeInTheDocument();
    expect(close).toHaveBeenCalledWith(meetingId, 4, expect.any(String));

    expect(screen.getByText("Closed")).toBeInTheDocument();
    expect(
      screen.getByText(
        new RegExp(`^Closed on ${formatInstant("2027-02-01T10:00:00.000Z", "en")}\\. The details`)
      )
    ).toHaveTextContent("A correction to a decision is added as a new entry");
    for (const name of [
      "Edit details",
      "Close meeting",
      "Add item",
      "Edit: Budget review",
      "Mark done: Budget review",
      "Remove: Office move",
      "Record decision: Budget review",
      "Edit decision: Hire one temp for Friday",
    ]) {
      expect(button(name)).not.toBeInTheDocument();
    }
    // The record stays readable, and the organizer can still follow up on it.
    expect(screen.getByText("Hire one temp for Friday")).toBeInTheDocument();
    for (const name of [
      "Add correction: Hire one temp for Friday",
      "Start next meeting",
      "Delete meeting",
    ]) {
      expect(button(name)).toBeEnabled();
    }
  });

  it("cancels closing without a request", async () => {
    const close = vi.fn<TeamMeetingsClient["close"]>();
    setup(mockClient({ close }));
    fireEvent.click(await screen.findByRole("button", { name: "Close meeting" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel" })
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(close).not.toHaveBeenCalled();
    expect(button("Close meeting")).toBeEnabled();
  });

  it("offers a reload when the meeting changed before it was closed", async () => {
    const close = vi
      .fn<TeamMeetingsClient["close"]>()
      .mockRejectedValueOnce(stale)
      .mockResolvedValueOnce(closedMeeting());
    const detail = vi
      .fn<TeamMeetingsClient["detail"]>()
      .mockResolvedValueOnce(meetingDetail())
      .mockResolvedValueOnce(meetingDetail({ version: 5 }));
    setup(mockClient({ close, detail }));
    const confirm = () => {
      fireEvent.click(screen.getByRole("button", { name: "Close meeting" }));
      fireEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", { name: "Close meeting" })
      );
    };
    await screen.findByRole("button", { name: "Close meeting" });
    confirm();
    expect(await screen.findByRole("alert")).toHaveTextContent("Someone else changed this meeting");
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    confirm();
    expect(await screen.findByText("The meeting is closed.")).toBeInTheDocument();
    expect(close.mock.calls.map((call) => call[1])).toEqual([4, 5]);
  });

  it("shows a correction with the decision it corrects and keeps the original readable", async () => {
    const third = correction({
      id: secondCorrectionId,
      text: "Three temps",
      correctsDecisionId: correctionId,
      recordedAt: "2027-02-03T08:00:00.000Z",
      recordedBy: ben,
    });
    const original = decision({ canEdit: false });
    const correctDecision = vi.fn<TeamMeetingsClient["correctDecision"]>(async () =>
      closedMeeting({ version: 7, decisions: [original, correction(), third] })
    );
    setup(
      mockClient({
        detail: vi.fn(async () => closedMeeting({ decisions: [original, correction()] })),
        correctDecision,
      })
    );
    const list = (await item("Budget review")).getByRole("list", {
      name: "Decisions: Budget review",
    });
    // One decision with its correction, not two separate decisions.
    const [thread] = Array.from(list.children) as HTMLElement[];
    expect(list.children).toHaveLength(1);
    expect(within(thread).getByText("Hire one temp for Friday")).toBeVisible();
    expect(within(thread).getByText("Hire one temp for Friday")).not.toHaveClass("line-through");
    expect(within(thread).getByText("Corrected")).toBeInTheDocument();
    expect(within(thread).getByText(/Recorded by Ben/)).toBeInTheDocument();
    const corrections = within(within(thread).getByRole("list", { name: "Correction" }));
    expect(corrections.getByText("Two temps, not one")).toBeInTheDocument();
    expect(corrections.getByText(/Correction by Lena/)).toHaveTextContent(
      formatInstant("2027-02-02T08:00:00.000Z", "en")
    );

    // A further correction is about the text that holds now.
    fireEvent.click(screen.getByRole("button", { name: "Add correction: Two temps, not one" }));
    const form = within(screen.getByRole("form", { name: "Add correction: Budget review" }));
    expect(form.getByLabelText("Correction")).toHaveFocus();
    expect(form.getByText(/stays on the record as it was written/)).toBeInTheDocument();
    fireEvent.click(form.getByRole("button", { name: "Add correction" }));
    expect(form.getByRole("alert")).toHaveTextContent("Enter the correction.");
    fireEvent.change(form.getByLabelText("Correction"), { target: { value: "Three temps" } });
    fireEvent.click(form.getByRole("button", { name: "Add correction" }));
    await formClosed();
    expect(screen.getByText("Three temps")).toBeInTheDocument();
    expect(correctDecision).toHaveBeenCalledWith(
      meetingId,
      correctionId,
      "Three temps",
      expect.any(String)
    );
    expect(within(thread).getAllByText("Corrected")).toHaveLength(2);
    expect(within(thread).getByText(/Correction by Ben/)).toBeInTheDocument();
    expect(within(thread).getByText("Hire one temp for Friday")).toBeVisible();
  });

  it("marks every entry but the last as corrected, also when one was corrected twice", async () => {
    const later = correction({ id: secondCorrectionId, text: "Three temps" });
    setup(
      mockClient({
        detail: vi.fn(async () =>
          closedMeeting({ decisions: [decision({ canEdit: false }), correction(), later] })
        ),
      })
    );
    const budget = await item("Budget review");
    expect(budget.getAllByText("Corrected")).toHaveLength(2);
    expect(budget.getByText("Three temps")).not.toHaveClass("text-muted-foreground");
    expect(budget.getByText("Two temps, not one")).toHaveClass("text-muted-foreground");
  });

  it("moves an unsaved correction onto the entry that holds after someone else corrected", async () => {
    const original = decision({ canEdit: false });
    const correctDecision = vi
      .fn<TeamMeetingsClient["correctDecision"]>()
      .mockRejectedValueOnce({
        status: 409,
        body: { code: "TeamMeetings:DECISION_ALREADY_CORRECTED" },
      })
      .mockResolvedValueOnce(closedMeeting({ version: 8, decisions: [original, correction()] }));
    const detail = vi
      .fn<TeamMeetingsClient["detail"]>()
      .mockResolvedValueOnce(closedMeeting({ decisions: [original] }))
      .mockResolvedValue(closedMeeting({ version: 7, decisions: [original, correction()] }));
    setup(mockClient({ detail, correctDecision }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Add correction: Hire one temp for Friday" })
    );
    const form = within(screen.getByRole("form", { name: "Add correction: Budget review" }));
    fireEvent.change(form.getByLabelText("Correction"), { target: { value: "My text" } });
    fireEvent.click(form.getByRole("button", { name: "Add correction" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reload" }));
    expect(await screen.findByText("Two temps, not one")).toBeInTheDocument();
    const moved = within(screen.getByRole("form", { name: "Add correction: Budget review" }));
    expect(moved.getByLabelText("Correction")).toHaveValue("My text");
    fireEvent.click(moved.getByRole("button", { name: "Add correction" }));
    await waitFor(() =>
      expect(correctDecision).toHaveBeenLastCalledWith(
        meetingId,
        correctionId,
        "My text",
        expect.any(String)
      )
    );
  });

  it("reloads and explains when the meeting was closed by someone else", async () => {
    const recordDecision = vi
      .fn<TeamMeetingsClient["recordDecision"]>()
      .mockRejectedValueOnce(closed);
    const detail = vi
      .fn<TeamMeetingsClient["detail"]>()
      .mockResolvedValueOnce(meetingDetail())
      .mockResolvedValueOnce(closedMeeting());
    const actions = vi.fn<TeamMeetingsClient["actions"]>(async () => actionList());
    setup(mockClient({ recordDecision, detail, actions }));
    fireEvent.click(await screen.findByRole("button", { name: "Record decision: Budget review" }));
    const form = within(screen.getByRole("form", { name: "Record decision: Budget review" }));
    fireEvent.change(form.getByLabelText("Decision"), { target: { value: "Too late" } });
    fireEvent.click(form.getByRole("button", { name: "Record decision" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This meeting was closed in the meantime, so your change was not saved."
    );
    expect(await screen.findByText("Closed")).toBeInTheDocument();
    expect(detail).toHaveBeenCalledTimes(2);
    expect(actions).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("form", { name: /Record decision/ })).not.toBeInTheDocument();
    expect(button("Reload")).not.toBeInTheDocument();
    expect(button("Add correction: Hire one temp for Friday")).toBeEnabled();
    // The explanation stays while the closed meeting is shown.
    expect(screen.getByRole("alert")).toHaveTextContent(
      "A closed meeting can no longer be changed"
    );
  });

  it.each([
    [
      "de",
      "Abgeschlossen",
      /können nicht mehr geändert werden/,
      "Korrektur hinzufügen",
      /Festgehalten von Ben/,
    ],
    ["vi", "Đã đóng", /Không thể thay đổi chi tiết/, "Thêm đính chính", /Người ghi: Ben/],
  ])("explains the closed state in %s", async (locale, badge, explanation, correct, recorded) => {
    setup(mockClient({ detail: vi.fn(async () => closedMeeting()) }), locale);
    expect(await screen.findByText(badge)).toBeInTheDocument();
    expect(screen.getByText(explanation)).toBeInTheDocument();
    expect(button(`${correct}: Hire one temp for Friday`)).toBeEnabled();
    expect(screen.getByText(recorded)).toBeInTheDocument();
  });
});

describe("Deleting a meeting", () => {
  it("deletes after a confirmation that follow-up tasks stay in Tasks, then opens the list", async () => {
    const remove = vi
      .fn<TeamMeetingsClient["remove"]>()
      .mockRejectedValueOnce(stale)
      .mockResolvedValueOnce({ id: meetingId, deleted: true });
    const detail = vi
      .fn<TeamMeetingsClient["detail"]>()
      .mockResolvedValueOnce(meetingDetail({ actionCount: 1 }))
      .mockResolvedValueOnce(meetingDetail({ version: 9, actionCount: 1 }));
    setup(mockClient({ remove, detail }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete meeting" }));
    const dialog = within(screen.getByRole("alertdialog", { name: "Delete this meeting?" }));
    expect(dialog.getByText(/“Weekly sync” is deleted/)).toHaveTextContent(
      "Its follow-up tasks stay in Tasks; they only lose their link to this meeting."
    );
    expect(remove).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Delete meeting" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Someone else changed this meeting");
    expect(screen.getByRole("heading", { name: "Weekly sync" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Delete meeting" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete meeting" })
    );
    expect(await screen.findByText("Meeting list opened")).toBeInTheDocument();
    expect(remove.mock.calls.map((call) => call[1])).toEqual([4, 9]);
  });

  it("lets the organizer delete a closed meeting", async () => {
    const remove = vi.fn<TeamMeetingsClient["remove"]>(async () => ({
      id: meetingId,
      deleted: true as const,
    }));
    setup(mockClient({ detail: vi.fn(async () => closedMeeting()), remove }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete meeting" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Delete meeting" })
    );
    expect(await screen.findByText("Meeting list opened")).toBeInTheDocument();
    expect(remove).toHaveBeenCalledWith(meetingId, 6, expect.any(String));
  });
});

describe("decisionThreads", () => {
  it("groups corrections with the decision they correct, in recorded order", () => {
    const other = decision({ id: hiringDecisionId, agendaItemId: hiringItemId });
    const late = correction({ id: secondCorrectionId, correctsDecisionId: correctionId });
    const threads = decisionThreads([decision(), other, correction(), late], budgetItemId);
    expect(threads).toHaveLength(1);
    expect(threads[0].root.id).toBe(decisionId);
    expect(threads[0].corrections.map((entry) => entry.id)).toEqual([
      correctionId,
      secondCorrectionId,
    ]);
    expect(decisionThreads([decision(), other], hiringItemId)[0].root.id).toBe(hiringDecisionId);
  });
});
