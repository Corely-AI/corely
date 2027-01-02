import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { toast } from "sonner";
import { TEAM_MEETINGS_LIMITS } from "@corely/contracts";
import { MeetingDetail } from "./meeting-detail";
import {
  action,
  actionList,
  ben,
  closedMeeting,
  correction,
  decision,
  lena,
  meetingId,
  minutesOverview,
  mira,
  mockClient,
  participantView,
  sentMinutes,
} from "./team-meetings-fixtures";
import type { TeamMeetingsClient } from "./team-meetings-client";
import { commandErrorKind, formatInstant } from "./team-meetings-copy";

function setup(client: TeamMeetingsClient, locale = "en") {
  render(
    <MemoryRouter initialEntries={[`/team-meetings/${meetingId}`]}>
      <MeetingDetail client={client} meetingId={meetingId} locale={locale} />
    </MemoryRouter>
  );
}
const minutes = async () => within(await screen.findByRole("region", { name: "Minutes" }));
/** Lena, who organized the closed meeting, with one corrected decision and one task. */
const sender = (overrides: Partial<TeamMeetingsClient> = {}) =>
  mockClient({
    detail: vi.fn(async () =>
      closedMeeting({ decisions: [decision({ canEdit: false }), correction()] })
    ),
    actions: vi.fn(async () => actionList({ items: [action()] })),
    minutes: vi.fn(async () => minutesOverview()),
    ...overrides,
  });
/** Opens the text and returns the form around it. */
async function prepare() {
  const section = await minutes();
  const button = await section.findByRole("button", { name: "Prepare minutes" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  return within(section.getByRole("form", { name: "Prepare minutes" }));
}
const textOf = (form: ReturnType<typeof within>) =>
  form.getByLabelText("Text of the minutes") as HTMLTextAreaElement;
const type = (form: ReturnType<typeof within>, value: string) =>
  fireEvent.change(textOf(form), { target: { value } });
const confirmDialog = () => within(screen.getByRole("alertdialog"));
const stale = { status: 409, body: { code: "TeamMeetings:STALE_VERSION" } };

afterEach(() => vi.restoreAllMocks());

describe("Meeting minutes", () => {
  it("lets every reader of a closed meeting read what was sent, newest first", async () => {
    const older = sentMinutes();
    const newer = sentMinutes({
      id: "2a2c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f",
      text: "Corrected minutes",
      sentAt: "2027-02-02T11:00:00.000Z",
      sentBy: null,
      recipients: [ben, mira],
    });
    const overview = vi.fn<TeamMeetingsClient["minutes"]>(async () =>
      minutesOverview({ sent: [older, newer], access: { canSend: false } })
    );
    setup(mockClient({ detail: vi.fn(async () => closedMeeting()), minutes: overview }));
    const section = await minutes();
    const [first, second] = await section.findAllByRole("listitem");
    expect(overview).toHaveBeenCalledWith(meetingId, expect.any(AbortSignal));
    expect(
      within(first).getByText(
        `Sent by a meeting manager on ${formatInstant("2027-02-02T11:00:00.000Z", "en")}`
      )
    ).toBeInTheDocument();
    expect(within(first).getByText("Corrected minutes")).toBeVisible();
    expect(within(first).getByText("Notified (2): Ben, Mira (Archived)")).toBeInTheDocument();
    expect(
      within(second).getByText(`Sent by Lena on ${formatInstant("2027-02-01T11:00:00.000Z", "en")}`)
    ).toBeInTheDocument();
    expect(within(second).getByText(/We hire one temp\./)).toBeInTheDocument();
    // Reading only: nothing to prepare, send or address.
    expect(section.queryByRole("button")).not.toBeInTheDocument();
    expect(section.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("says when nothing was sent yet", async () => {
    setup(mockClient({ detail: vi.fn(async () => closedMeeting()) }));
    const section = await minutes();
    expect(await section.findByText("No minutes have been sent yet.")).toBeInTheDocument();
    expect(section.queryByRole("button", { name: "Prepare minutes" })).not.toBeInTheDocument();
  });

  it("only hints at minutes while the meeting is open, and only to who could send them", async () => {
    const organizer = mockClient();
    setup(organizer);
    const section = await minutes();
    expect(
      section.getByText("You can send minutes to the participants once the meeting is closed.")
    ).toBeInTheDocument();
    expect(section.queryByRole("button")).not.toBeInTheDocument();
    expect(organizer.minutes).not.toHaveBeenCalled();
  });

  it("shows a participant of an open meeting nothing about minutes", async () => {
    const participant = mockClient({ detail: vi.fn(async () => participantView()) });
    setup(participant);
    await screen.findByRole("heading", { name: "Weekly sync" });
    await screen.findByText("No follow-up tasks yet.");
    expect(screen.queryByRole("region", { name: "Minutes" })).not.toBeInTheDocument();
    expect(participant.minutes).not.toHaveBeenCalled();
  });

  it("prepares the text from the record and shows who is and who is not notified", async () => {
    const client = sender();
    setup(client);
    const form = await prepare();
    const field = textOf(form);
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute("maxlength", String(TEAM_MEETINGS_LIMITS.minutesTextMax));
    const text = field.value;
    expect(text).toContain("Minutes: Weekly sync");
    expect(text).toContain("Participants: Lena, Ben, Mira");
    expect(text).toMatch(/- Decision \(corrected on .+\): Two temps, not one/);
    expect(text).toContain("Earlier wording, no longer valid: Hire one temp for Friday");
    expect(text).toContain("- Follow-up task: Book the temp · Assigned to Ben");
    expect(form.getByText(`${text.length} of 8000 characters`)).toBeInTheDocument();

    const notified = within(form.getByRole("list", { name: "Will be notified (1)" }));
    expect(notified.getAllByRole("listitem").map((row) => row.textContent)).toEqual(["Ben"]);
    const missed = within(form.getByRole("list", { name: "Will not be notified (1)" }));
    expect(missed.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "Mira — staff profile archived",
    ]);
    expect(form.getByText(/No email is sent.+nobody else can be added/)).toBeInTheDocument();
    // The text is the only thing to fill in: recipients cannot be added or removed.
    expect(form.getAllByRole("textbox")).toHaveLength(1);
    expect(form.queryByRole("combobox")).not.toBeInTheDocument();
    expect(form.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(client.sendMinutes).not.toHaveBeenCalled();
  });

  it("names every reason a participant is not reached", async () => {
    setup(
      sender({
        minutes: vi.fn(async () =>
          minutesOverview({
            recipients: [],
            notReached: [
              { person: mira, reason: "archived" },
              { person: ben, reason: "no-account" },
              { person: { ...lena, displayName: "" }, reason: "no-access" },
            ],
          })
        ),
      })
    );
    const form = await prepare();
    const missed = within(form.getByRole("list", { name: "Will not be notified (3)" }));
    expect(missed.getAllByRole("listitem").map((row) => row.textContent)).toEqual([
      "Mira — staff profile archived",
      "Ben — no linked account",
      "Former staff member — no access to meetings",
    ]);
    // With nobody to notify there is nothing to send.
    expect(
      form.getByText(
        "None of the other participants can be notified right now, so minutes cannot be sent."
      )
    ).toBeInTheDocument();
    expect(form.getByRole("button", { name: "Send minutes" })).toBeDisabled();
  });

  it("sends exactly the edited text, and only after a confirmation", async () => {
    const success = vi.spyOn(toast, "success");
    const sendMinutes = vi.fn<TeamMeetingsClient["sendMinutes"]>(async (_id, body) =>
      minutesOverview({ meetingVersion: 7, sent: [sentMinutes({ text: body.text })] })
    );
    const detail = vi
      .fn<TeamMeetingsClient["detail"]>()
      .mockResolvedValueOnce(closedMeeting())
      .mockResolvedValueOnce(closedMeeting({ version: 7, minutesCount: 1 }));
    const overview = vi.fn<TeamMeetingsClient["minutes"]>(async () => minutesOverview());
    setup(sender({ detail, minutes: overview, sendMinutes }));
    const form = await prepare();
    type(form, "  We hire two temps.\nBen books them.  ");
    fireEvent.click(form.getByRole("button", { name: "Send minutes" }));
    // Nothing is sent by pressing the button alone.
    const dialog = confirmDialog();
    expect(dialog.getByText("Send these minutes?")).toBeInTheDocument();
    expect(dialog.getByText(/Will be notified: Ben\./)).toBeInTheDocument();
    expect(sendMinutes).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(sendMinutes).not.toHaveBeenCalled();

    fireEvent.click(form.getByRole("button", { name: "Send minutes" }));
    fireEvent.click(confirmDialog().getByRole("button", { name: "Send to 1 participant" }));
    const section = await minutes();
    await waitFor(() => expect(section.queryByRole("form")).not.toBeInTheDocument());
    // The body carries the text and the version, and no recipients.
    expect(sendMinutes).toHaveBeenCalledTimes(1);
    expect(sendMinutes).toHaveBeenCalledWith(
      meetingId,
      { text: "We hire two temps.\nBen books them.", expectedVersion: 6 },
      expect.any(String)
    );
    expect(success).toHaveBeenCalledWith("The minutes were sent.");
    const [sent] = section.getAllByRole("listitem");
    expect(within(sent).getByText(/We hire two temps\./)).toBeInTheDocument();
    // The meeting is read again for its new version; the answer already held the overview.
    await waitFor(() => expect(detail).toHaveBeenCalledTimes(2));
    expect(overview).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(section.getByRole("button", { name: "Prepare minutes" })).toBeEnabled()
    );
  });

  it("offers a reload when the meeting could not be read again after sending", async () => {
    const detail = vi
      .fn<TeamMeetingsClient["detail"]>()
      .mockResolvedValueOnce(closedMeeting())
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValue(closedMeeting({ version: 7, minutesCount: 1 }));
    setup(sender({ detail }));
    const form = await prepare();
    fireEvent.click(form.getByRole("button", { name: "Send minutes" }));
    fireEvent.click(confirmDialog().getByRole("button", { name: "Send to 1 participant" }));
    const section = await minutes();
    // The minutes are sent and listed; only preparing another text waits for the current record.
    expect(await section.findByText(/We hire one temp\./)).toBeInTheDocument();
    const reload = await section.findByRole("button", { name: "Reload" });
    expect(section.getByRole("button", { name: "Prepare minutes" })).toBeDisabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(reload);
    await waitFor(() =>
      expect(section.getByRole("button", { name: "Prepare minutes" })).toBeEnabled()
    );
    expect(section.queryByRole("button", { name: "Reload" })).not.toBeInTheDocument();
  });

  it("refuses an empty text and a text that is too long before asking to confirm", async () => {
    const client = sender();
    setup(client);
    const form = await prepare();
    type(form, "   ");
    fireEvent.click(form.getByRole("button", { name: "Send minutes" }));
    expect(form.getByRole("alert")).toHaveTextContent("Enter the text of the minutes.");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    type(form, "x".repeat(TEAM_MEETINGS_LIMITS.minutesTextMax + 1));
    expect(form.getByRole("alert")).toHaveTextContent("Shorten it to at most 8000 characters.");
    expect(form.getByRole("button", { name: "Send minutes" })).toBeDisabled();
    expect(client.sendMinutes).not.toHaveBeenCalled();
  });

  it("keeps the typed text and loads the meeting again after a stale version", async () => {
    const sendMinutes = vi
      .fn<TeamMeetingsClient["sendMinutes"]>()
      .mockRejectedValueOnce(stale)
      .mockResolvedValueOnce(minutesOverview({ meetingVersion: 8, sent: [sentMinutes()] }));
    const third = correction({
      id: "4d1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f",
      text: "Three temps",
      correctsDecisionId: correction().id,
    });
    const detail = vi
      .fn<TeamMeetingsClient["detail"]>()
      .mockResolvedValueOnce(closedMeeting())
      .mockResolvedValue(
        closedMeeting({
          version: 7,
          decisions: [decision({ canEdit: false }), correction(), third],
        })
      );
    const overview = vi
      .fn<TeamMeetingsClient["minutes"]>()
      .mockResolvedValueOnce(minutesOverview())
      .mockResolvedValue(
        minutesOverview({ meetingVersion: 7, recipients: [ben, mira], notReached: [] })
      );
    setup(sender({ detail, minutes: overview, sendMinutes }));
    const form = await prepare();
    type(form, "My own wording");
    fireEvent.click(form.getByRole("button", { name: "Send minutes" }));
    fireEvent.click(confirmDialog().getByRole("button", { name: "Send to 1 participant" }));

    expect(await form.findByRole("alert")).toHaveTextContent(
      "This meeting changed after the text was prepared. It was loaded again and your text is kept."
    );
    // The meeting and the recipients are current again without a click; the text is untouched.
    expect(await screen.findByText("Three temps")).toBeInTheDocument();
    await waitFor(() =>
      expect(form.getByRole("list", { name: "Will be notified (2)" })).toBeInTheDocument()
    );
    expect(textOf(form)).toHaveValue("My own wording");
    expect(sendMinutes.mock.calls[0][1]).toEqual({ text: "My own wording", expectedVersion: 6 });

    // Sending again is a new decision of the person, against the version now on screen.
    await waitFor(() => expect(form.getByRole("button", { name: "Send minutes" })).toBeEnabled());
    fireEvent.click(form.getByRole("button", { name: "Send minutes" }));
    fireEvent.click(confirmDialog().getByRole("button", { name: "Send to 2 participants" }));
    await waitFor(() => expect(sendMinutes).toHaveBeenCalledTimes(2));
    expect(sendMinutes.mock.calls[1][1]).toEqual({ text: "My own wording", expectedVersion: 7 });
    // A different request, so it does not reuse the key of the refused one.
    expect(sendMinutes.mock.calls[1][2]).not.toBe(sendMinutes.mock.calls[0][2]);
  });

  it("explains a refusal by its rule and shows who can be notified now", async () => {
    const refusal = (code: string) => ({ status: 409, body: { code: `TeamMeetings:${code}` } });
    const sendMinutes = vi
      .fn<TeamMeetingsClient["sendMinutes"]>()
      .mockRejectedValueOnce(refusal("NO_MINUTES_RECIPIENTS"))
      .mockRejectedValueOnce(refusal("MEETING_NOT_CLOSED"));
    const overview = vi
      .fn<TeamMeetingsClient["minutes"]>()
      .mockResolvedValueOnce(minutesOverview())
      .mockResolvedValueOnce(minutesOverview({ recipients: [ben, lena] }));
    setup(sender({ minutes: overview, sendMinutes }));
    const form = await prepare();
    const send = (label: string) => {
      fireEvent.click(form.getByRole("button", { name: "Send minutes" }));
      fireEvent.click(confirmDialog().getByRole("button", { name: label }));
    };
    send("Send to 1 participant");
    expect(await form.findByRole("alert")).toHaveTextContent(
      "None of the other participants can be notified right now, so minutes cannot be sent."
    );
    // The recipients are read again, because the refusal says they changed.
    await waitFor(() => expect(overview).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(form.getByRole("list", { name: "Will be notified (2)" })).toBeInTheDocument()
    );
    expect(textOf(form).value).toContain("Minutes: Weekly sync");

    send("Send to 2 participants");
    await waitFor(() =>
      expect(form.getByRole("alert")).toHaveTextContent(
        "This meeting is not closed, so minutes cannot be sent. Reload the meeting."
      )
    );
    expect(form.getByRole("button", { name: "Reload" })).toBeEnabled();
  });

  it("offers nothing more to send once the limit is reached", async () => {
    const sent = Array.from({ length: TEAM_MEETINGS_LIMITS.minutesPerMeeting }, (_, index) =>
      sentMinutes({ id: `${index}a2c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f`, text: `Version ${index}` })
    );
    setup(sender({ minutes: vi.fn(async () => minutesOverview({ sent })) }));
    const section = await minutes();
    expect(
      await section.findByText("The minutes of a meeting can be sent at most 10 times.")
    ).toBeInTheDocument();
    expect(section.queryByRole("button", { name: "Prepare minutes" })).not.toBeInTheDocument();
    expect(section.getAllByRole("listitem")).toHaveLength(10);
  });

  it("says when the tasks are missing from the text because Tasks did not answer", async () => {
    setup(sender({ actions: vi.fn(async () => Promise.reject({ status: 500 })) }));
    const form = await prepare();
    expect(
      form.getByText("The follow-up tasks could not be loaded, so they are not in this text.")
    ).toBeInTheDocument();
    expect(textOf(form).value).not.toContain("Follow-up task:");
    expect(textOf(form).value).toContain("Two temps, not one");
  });

  it("tells the sender that tasks they cannot see are left out", async () => {
    const hidden = action({ task: { availability: "unavailable" } });
    setup(sender({ actions: vi.fn(async () => actionList({ items: [hidden] })) }));
    const form = await prepare();
    expect(
      form.getByText(/left out of the text because you cannot see them in Tasks/)
    ).toBeInTheDocument();
    expect(textOf(form).value).not.toContain("Follow-up task:");
  });

  it("discards the text on cancel and returns to the button", async () => {
    const client = sender();
    setup(client);
    const form = await prepare();
    type(form, "Not for sending");
    fireEvent.click(form.getByRole("button", { name: "Cancel" }));
    const section = await minutes();
    expect(section.queryByRole("form")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(section.getByRole("button", { name: "Prepare minutes" })).toHaveFocus()
    );
    expect(client.sendMinutes).not.toHaveBeenCalled();
    // Preparing again starts from the record, not from what was discarded.
    expect(textOf(await prepare()).value).toContain("Minutes: Weekly sync");
  });

  it("retries a failed load of the minutes without touching the meeting", async () => {
    const overview = vi
      .fn<TeamMeetingsClient["minutes"]>()
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValueOnce(
        minutesOverview({ sent: [sentMinutes()], access: { canSend: false } })
      );
    const detail = vi.fn<TeamMeetingsClient["detail"]>(async () => closedMeeting());
    setup(mockClient({ detail, minutes: overview }));
    const section = await minutes();
    expect(await section.findByRole("alert")).toHaveTextContent("Could not load the minutes.");
    expect(screen.getByRole("heading", { name: "Weekly sync" })).toBeInTheDocument();
    fireEvent.click(section.getByRole("button", { name: "Retry" }));
    expect(await section.findByText(/We hire one temp\./)).toBeInTheDocument();
    expect(detail).toHaveBeenCalledTimes(1);
  });

  it("composes and labels the minutes in German", async () => {
    setup(sender(), "de");
    const section = within(await screen.findByRole("region", { name: "Protokoll" }));
    const button = await section.findByRole("button", { name: "Protokoll vorbereiten" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    const form = within(section.getByRole("form", { name: "Protokoll vorbereiten" }));
    const field = form.getByLabelText("Text des Protokolls") as HTMLTextAreaElement;
    expect(field.value).toContain("Protokoll: Weekly sync");
    expect(field.value).toContain("Frühere Fassung, nicht mehr gültig: Hire one temp for Friday");
    expect(form.getByRole("list", { name: "Werden benachrichtigt (1)" })).toBeInTheDocument();
    expect(form.getByText("Mira — Personalprofil archiviert")).toBeInTheDocument();
    fireEvent.click(form.getByRole("button", { name: "Protokoll senden" }));
    expect(confirmDialog().getByRole("button", { name: "An 1 Person senden" })).toBeEnabled();
  });

  it("composes and labels the minutes in Vietnamese", async () => {
    setup(sender(), "vi");
    const section = within(await screen.findByRole("region", { name: "Biên bản" }));
    const button = await section.findByRole("button", { name: "Soạn biên bản" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    const form = within(section.getByRole("form", { name: "Soạn biên bản" }));
    const field = form.getByLabelText("Nội dung biên bản") as HTMLTextAreaElement;
    expect(field.value).toContain("Biên bản: Weekly sync");
    expect(field.value).toContain(
      "Nội dung trước đây, không còn hiệu lực: Hire one temp for Friday"
    );
    expect(form.getByText("Mira — hồ sơ nhân viên đã lưu trữ")).toBeInTheDocument();
    fireEvent.click(form.getByRole("button", { name: "Gửi biên bản" }));
    expect(confirmDialog().getByRole("button", { name: "Gửi cho 1 người tham gia" })).toBeEnabled();
  });
});

describe("Minutes refusals", () => {
  it("maps each rule to its own state instead of a stale version", () => {
    const kind = (code: string) =>
      commandErrorKind({ status: 409, body: { code: `TeamMeetings:${code}` } });
    expect(kind("NO_MINUTES_RECIPIENTS")).toBe("noMinutesRecipients");
    expect(kind("MINUTES_LIMIT_EXCEEDED")).toBe("minutesLimit");
    expect(kind("MEETING_NOT_CLOSED")).toBe("notClosed");
    expect(kind("STALE_VERSION")).toBe("conflict");
  });
});
