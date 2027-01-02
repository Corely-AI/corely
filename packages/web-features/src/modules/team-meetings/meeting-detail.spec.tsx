import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { TeamMeetingDetail } from "@corely/contracts";
import { MeetingDetail } from "./meeting-detail";
import {
  agendaItem,
  ben,
  benId,
  budgetItemId,
  hiringItemId,
  lena,
  lenaId,
  meetingDetail,
  meetingId,
  miraId,
  mockClient,
  nextMeetingId,
  officeItemId,
  participantView,
  previousMeetingId,
} from "./team-meetings-fixtures";
import type { TeamMeetingsClient } from "./team-meetings-client";
import { formatInstant, toLocalInput } from "./team-meetings-copy";
import { meetingFields, meetingFormValues, rebaseMeetingValues } from "./meeting-form";

function Opened({ client, locale }: { client: TeamMeetingsClient; locale: string }) {
  return (
    <Routes>
      <Route
        path={`/team-meetings/${meetingId}`}
        element={<MeetingDetail client={client} meetingId={meetingId} locale={locale} />}
      />
      <Route path="/team-meetings/:id" element={<p>Other meeting opened</p>} />
    </Routes>
  );
}
function setup(client: TeamMeetingsClient, locale = "en") {
  render(
    <MemoryRouter initialEntries={[`/team-meetings/${meetingId}`]}>
      <Opened client={client} locale={locale} />
    </MemoryRouter>
  );
}
const agenda = () => within(screen.getByRole("region", { name: "Agenda" }));
const items = () => agenda().getAllByRole("listitem");
const stale = { status: 409, body: { code: "TeamMeetings:STALE_VERSION" } };

describe("Meeting detail", () => {
  it("shows the details, the participants and the ordered agenda", async () => {
    setup(mockClient({ detail: vi.fn(async () => meetingDetail({ previousMeetingId })) }));
    expect(await screen.findByRole("heading", { name: "Weekly sync" })).toBeInTheDocument();
    const details = within(screen.getByRole("region", { name: "Details" }));
    expect(details.getByText(formatInstant("2027-02-01T09:00:00.000Z", "en"))).toBeInTheDocument();
    expect(details.getByText("45 min")).toBeInTheDocument();
    expect(details.getByText("Participants (3)")).toBeInTheDocument();
    const people = details.getAllByRole("listitem");
    expect(people.map((person) => person.textContent)).toEqual(["Lena", "Ben", "MiraArchived"]);
    expect(details.getByRole("link", { name: "Previous meeting" })).toHaveAttribute(
      "href",
      `/team-meetings/${previousMeetingId}`
    );

    const [budget, hiring, office] = items();
    expect(within(budget).getByRole("heading", { name: "Budget review" })).toBeInTheDocument();
    expect(within(budget).getByText("Led by Ben")).toBeInTheDocument();
    expect(within(budget).getByText("Bring the first quarter numbers")).toBeInTheDocument();
    expect(
      within(budget).getByRole("link", { name: "Procedure: Budget checklist" })
    ).toHaveAttribute("href", "/knowledge/published/procedure-budget");
    expect(within(hiring).getByText("Done")).toBeInTheDocument();
    expect(within(office).getByText("Suggested by Ben")).toBeInTheDocument();
    expect(
      within(office).getByText("You don't have access to this linked document.")
    ).toBeInTheDocument();
    expect(within(office).queryByRole("link")).not.toBeInTheDocument();
  });

  it("offers the organizer every agenda action", async () => {
    setup(mockClient());
    await screen.findByRole("heading", { name: "Weekly sync" });
    for (const name of [
      "Edit details",
      "Start next meeting",
      "Add item",
      "Mark done: Budget review",
      "Edit: Budget review",
      "Remove: Budget review",
      "Move down: Budget review",
      "Mark not done: Hiring update",
      "Accept: Office move",
      "Remove: Office move",
    ]) {
      expect(screen.getByRole("button", { name })).toBeEnabled();
    }
    expect(screen.getByRole("button", { name: "Move up: Budget review" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move down: Office move" })).toBeDisabled();
    // A suggestion is accepted before it can be finished.
    expect(
      screen.queryByRole("button", { name: "Mark done: Office move" })
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Suggest an item" })).not.toBeInTheDocument();
  });

  it("lets a participant suggest items and change only their own suggestion", async () => {
    const addItem = vi.fn<TeamMeetingsClient["addItem"]>(async () => participantView());
    const removeItem = vi.fn<TeamMeetingsClient["removeItem"]>(async () => participantView());
    setup(mockClient({ detail: vi.fn(async () => participantView()), addItem, removeItem }));
    await screen.findByRole("heading", { name: "Weekly sync" });
    for (const name of [
      "Edit details",
      "Start next meeting",
      "Add item",
      "Mark done: Budget review",
      "Edit: Budget review",
      "Remove: Budget review",
      "Move down: Budget review",
      "Accept: Office move",
    ]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }

    fireEvent.click(screen.getByRole("button", { name: "Suggest an item" }));
    const form = within(screen.getByRole("form", { name: "Suggest an item" }));
    expect(form.getByText(/The organizer decides/)).toBeInTheDocument();
    fireEvent.change(form.getByLabelText("Item"), { target: { value: " Parking " } });
    fireEvent.click(form.getByRole("button", { name: "Suggest an item" }));
    await waitFor(() =>
      expect(addItem).toHaveBeenCalledWith(
        meetingId,
        { title: "Parking", ownerStaffId: null, notes: null, link: null },
        expect.any(String)
      )
    );

    fireEvent.click(screen.getByRole("button", { name: "Withdraw: Office move" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Withdraw" })
    );
    await waitFor(() =>
      expect(removeItem).toHaveBeenCalledWith(meetingId, officeItemId, 4, expect.any(String))
    );
  });

  it("accepts a suggestion at the loaded version", async () => {
    const acceptItem = vi.fn<TeamMeetingsClient["acceptItem"]>(async () =>
      meetingDetail({
        version: 5,
        agenda: [agendaItem({ id: officeItemId, title: "Office move", addedBy: ben })],
      })
    );
    setup(mockClient({ acceptItem }));
    fireEvent.click(await screen.findByRole("button", { name: "Accept: Office move" }));
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(acceptItem).toHaveBeenCalledWith(meetingId, officeItemId, 4, expect.any(String));
    expect(screen.queryByText("Suggested by Ben")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Accept: Office move" })).not.toBeInTheDocument();
  });

  it("marks an item done and sends its unchanged fields with the version", async () => {
    const updateItem = vi.fn<TeamMeetingsClient["updateItem"]>(async () =>
      meetingDetail({ version: 5 })
    );
    setup(mockClient({ updateItem }));
    fireEvent.click(await screen.findByRole("button", { name: "Mark done: Budget review" }));
    await waitFor(() =>
      expect(updateItem).toHaveBeenCalledWith(
        meetingId,
        budgetItemId,
        {
          title: "Budget review",
          ownerStaffId: benId,
          notes: "Bring the first quarter numbers",
          link: { kind: "procedure", id: "procedure-budget" },
          done: true,
          expectedVersion: 4,
        },
        expect.any(String)
      )
    );
    fireEvent.click(screen.getByRole("button", { name: "Mark not done: Hiring update" }));
    await waitFor(() =>
      expect(updateItem).toHaveBeenLastCalledWith(
        meetingId,
        hiringItemId,
        expect.objectContaining({ done: false, link: null, expectedVersion: 5 }),
        expect.any(String)
      )
    );
  });

  it("marks an item done without touching a linked record the reader cannot open", async () => {
    const accepted = agendaItem({
      id: officeItemId,
      title: "Office move",
      link: { kind: "procedure", status: "unavailable" },
    });
    const updateItem = vi.fn<TeamMeetingsClient["updateItem"]>(async () =>
      meetingDetail({ agenda: [{ ...accepted, done: true }], version: 5 })
    );
    setup(
      mockClient({ detail: vi.fn(async () => meetingDetail({ agenda: [accepted] })), updateItem })
    );
    const [office] = await waitFor(items);
    expect(
      within(office).getByText("You don't have access to this linked procedure.")
    ).toBeInTheDocument();
    expect(within(office).getByText(/Only someone who can open the linked record/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Edit: Office move" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove: Office move" })).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: "Mark done: Office move" }));
    await waitFor(() => expect(updateItem).toHaveBeenCalledTimes(1));
    const [, , payload] = updateItem.mock.calls[0];
    // The link is left out, not sent as null: the server keeps what is stored.
    expect(payload).toEqual({
      title: "Office move",
      ownerStaffId: accepted.ownerStaffId,
      notes: accepted.notes,
      done: true,
      expectedVersion: 4,
    });
    expect(payload).not.toHaveProperty("link");
  });

  it("moves an item by sending the complete new order", async () => {
    const reordered = meetingDetail();
    reordered.agenda = [reordered.agenda[1], reordered.agenda[0], reordered.agenda[2]];
    const reorderAgenda = vi.fn<TeamMeetingsClient["reorderAgenda"]>(async () => ({
      ...reordered,
      version: 5,
    }));
    setup(mockClient({ reorderAgenda }));
    const down = await screen.findByRole("button", { name: "Move down: Budget review" });
    down.focus();
    fireEvent.click(down);
    await waitFor(() =>
      expect(reorderAgenda).toHaveBeenCalledWith(
        meetingId,
        { itemIds: [hiringItemId, budgetItemId, officeItemId], expectedVersion: 4 },
        expect.any(String)
      )
    );
    await waitFor(() =>
      expect(items().map((item) => within(item).getByRole("heading").textContent)).toEqual([
        "Hiring update",
        "Budget review",
        "Office move",
      ])
    );
    expect(agenda().getByText("“Budget review” is now item 2 of 3.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move down: Budget review" })).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: "Move up: Office move" }));
    await waitFor(() =>
      expect(reorderAgenda).toHaveBeenLastCalledWith(
        meetingId,
        { itemIds: [hiringItemId, officeItemId, budgetItemId], expectedVersion: 5 },
        expect.any(String)
      )
    );
  });

  it("adds an item with an owner and a pasted procedure link", async () => {
    const addItem = vi
      .fn<TeamMeetingsClient["addItem"]>()
      .mockRejectedValueOnce({ status: 400, body: { code: "TeamMeetings:LINK_UNAVAILABLE" } })
      .mockResolvedValueOnce(meetingDetail({ version: 5 }));
    setup(mockClient({ addItem }));
    fireEvent.click(await screen.findByRole("button", { name: "Add item" }));
    const form = within(screen.getByRole("form", { name: "Add item" }));
    expect(form.getByLabelText("Item")).toHaveFocus();
    fireEvent.click(form.getByRole("button", { name: "Add item" }));
    expect(form.getByRole("alert")).toHaveTextContent("Enter what the item is about");
    fireEvent.change(form.getByLabelText("Item"), { target: { value: "Fire drill" } });
    fireEvent.change(form.getByLabelText("Led by (optional)"), { target: { value: benId } });
    fireEvent.change(form.getByLabelText("Notes (optional)"), { target: { value: "Ten minutes" } });
    fireEvent.change(form.getByLabelText("Linked record (optional)"), {
      target: { value: "procedure" },
    });
    fireEvent.change(form.getByLabelText("Procedure link or ID"), {
      target: { value: "https://elsewhere.example/knowledge/published/fire-drill" },
    });
    fireEvent.click(form.getByRole("button", { name: "Add item" }));
    expect(form.getByRole("alert")).toHaveTextContent("valid procedure link");
    expect(addItem).not.toHaveBeenCalled();
    fireEvent.change(form.getByLabelText("Procedure link or ID"), {
      target: { value: `${window.location.origin}/knowledge/published/fire-drill` },
    });
    fireEvent.click(form.getByRole("button", { name: "Add item" }));
    expect(await form.findByRole("alert")).toHaveTextContent("cannot open it");
    fireEvent.click(form.getByRole("button", { name: "Add item" }));
    await waitFor(() =>
      expect(screen.queryByRole("form", { name: "Add item" })).not.toBeInTheDocument()
    );
    expect(addItem).toHaveBeenLastCalledWith(
      meetingId,
      {
        title: "Fire drill",
        ownerStaffId: benId,
        notes: "Ten minutes",
        link: { kind: "procedure", id: "fire-drill" },
      },
      expect.any(String)
    );
    expect(screen.getByRole("button", { name: "Add item" })).toHaveFocus();
    // The refused attempt was never applied, so its retry may reuse the key.
    expect(addItem.mock.calls[1][2]).toBe(addItem.mock.calls[0][2]);
  });

  it("removes an item only after confirmation", async () => {
    const removeItem = vi.fn<TeamMeetingsClient["removeItem"]>(async () =>
      meetingDetail({ version: 5, agenda: [] })
    );
    setup(mockClient({ removeItem }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove: Budget review" }));
    const dialog = within(screen.getByRole("alertdialog"));
    expect(dialog.getByText(/“Budget review” is taken off the agenda/)).toBeInTheDocument();
    expect(removeItem).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Remove" }));
    await waitFor(() =>
      expect(removeItem).toHaveBeenCalledWith(meetingId, budgetItemId, 4, expect.any(String))
    );
    expect(await screen.findByText(/Nothing is on the agenda yet/)).toBeInTheDocument();
  });

  it("reports a stale version, reloads on request and keeps the entered item", async () => {
    const latest = meetingDetail({
      version: 7,
      agenda: [
        agendaItem({ notes: "Changed by Ben" }),
        agendaItem({ id: hiringItemId, title: "New" }),
      ],
    });
    const updateItem = vi
      .fn<TeamMeetingsClient["updateItem"]>()
      .mockRejectedValueOnce(stale)
      .mockResolvedValueOnce({ ...latest, version: 8 });
    const detail = vi
      .fn<TeamMeetingsClient["detail"]>()
      .mockResolvedValueOnce(meetingDetail())
      .mockResolvedValueOnce(latest);
    setup(mockClient({ updateItem, detail }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit: Budget review" }));
    const form = () => within(screen.getByRole("form", { name: "Edit item" }));
    fireEvent.change(form().getByLabelText("Item"), { target: { value: "Budget 2027" } });
    fireEvent.click(form().getByRole("button", { name: "Save item" }));
    expect(await form().findByRole("alert")).toHaveTextContent("Someone else changed this meeting");
    expect(updateItem.mock.calls[0][2]).toMatchObject({ title: "Budget 2027", expectedVersion: 4 });
    expect(detail).toHaveBeenCalledTimes(1);

    fireEvent.click(form().getByRole("button", { name: "Reload" }));
    expect(await screen.findByRole("heading", { name: "New" })).toBeInTheDocument();
    expect(form().queryByRole("alert")).not.toBeInTheDocument();
    expect(form().getByLabelText("Item")).toHaveValue("Budget 2027");
    expect(form().getByLabelText("Notes (optional)")).toHaveValue("Changed by Ben");
    fireEvent.click(form().getByRole("button", { name: "Save item" }));
    await waitFor(() => expect(updateItem).toHaveBeenCalledTimes(2));
    expect(updateItem.mock.calls[1][2]).toMatchObject({
      title: "Budget 2027",
      notes: "Changed by Ben",
      expectedVersion: 7,
    });
    expect(updateItem.mock.calls[1][3]).not.toBe(updateItem.mock.calls[0][3]);
  });

  it("offers a reload after a stale one-click action instead of repeating it", async () => {
    const acceptItem = vi.fn<TeamMeetingsClient["acceptItem"]>().mockRejectedValueOnce(stale);
    const detail = vi
      .fn<TeamMeetingsClient["detail"]>()
      .mockResolvedValueOnce(meetingDetail())
      .mockResolvedValueOnce(meetingDetail({ version: 9, title: "Weekly sync (moved)" }));
    setup(mockClient({ acceptItem, detail }));
    fireEvent.click(await screen.findByRole("button", { name: "Accept: Office move" }));
    expect(await agenda().findByRole("alert")).toHaveTextContent(
      "Someone else changed this meeting"
    );
    fireEvent.click(agenda().getByRole("button", { name: "Reload" }));
    expect(await screen.findByRole("heading", { name: "Weekly sync (moved)" })).toBeInTheDocument();
    expect(agenda().queryByRole("alert")).not.toBeInTheDocument();
    expect(acceptItem).toHaveBeenCalledTimes(1);
  });

  it("edits the details at the loaded version and keeps attendees who were archived", async () => {
    const update = vi.fn<TeamMeetingsClient["update"]>(async () =>
      meetingDetail({ version: 5, title: "Weekly sync 2" })
    );
    setup(mockClient({ update }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit details" }));
    expect(await screen.findByRole("checkbox", { name: "Mira (Archived)" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Ben" })).toBeChecked();
    expect(screen.getByLabelText("Organizer")).toHaveTextContent("Lena");
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Weekly sync 2" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Ben" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("heading", { name: "Weekly sync 2" })).toBeInTheDocument();
    expect(update).toHaveBeenCalledWith(
      meetingId,
      {
        title: "Weekly sync 2",
        startsAt: "2027-02-01T09:00:00.000Z",
        durationMinutes: 45,
        organizerStaffId: lenaId,
        participantStaffIds: [lenaId, miraId],
        expectedVersion: 4,
      },
      expect.any(String)
    );
    expect(screen.queryByLabelText("Title")).not.toBeInTheDocument();
  });

  it("keeps the previous organizer on the meeting when a manager names another one", async () => {
    const update = vi.fn<TeamMeetingsClient["update"]>(async () => meetingDetail({ version: 5 }));
    const managed = meetingDetail({
      access: { ...meetingDetail().access, canManage: true },
    });
    setup(mockClient({ update, detail: vi.fn(async () => managed) }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit details" }));
    expect(await screen.findByRole("checkbox", { name: "Ben" })).toBeChecked();
    const organizer = screen.getByLabelText("Organizer");
    fireEvent.change(organizer, { target: { value: benId } });
    expect(screen.getByRole("checkbox", { name: "Lena" })).toBeChecked();
    // Changing one's mind restores what was there.
    fireEvent.change(organizer, { target: { value: lenaId } });
    expect(screen.getByRole("checkbox", { name: "Ben" })).toBeChecked();
    fireEvent.change(organizer, { target: { value: benId } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(
        meetingId,
        expect.objectContaining({
          organizerStaffId: benId,
          participantStaffIds: [benId, miraId, lenaId],
        }),
        expect.any(String)
      )
    );
  });

  it("asks for the staff list again after it could not be loaded", async () => {
    const staffOptions = vi
      .fn<TeamMeetingsClient["staffOptions"]>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ items: [{ id: nextMeetingId, displayName: "Noor" }] });
    setup(mockClient({ staffOptions }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit details" }));
    expect(await screen.findByRole("checkbox", { name: "Ben" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Noor" })).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("The staff list could not be loaded");
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Renamed" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Ben" }));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("checkbox", { name: "Noor" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toHaveValue("Renamed");
    expect(screen.getByRole("checkbox", { name: "Ben" })).not.toBeChecked();
  });

  it("keeps edited details and takes over other changes after a stale save", async () => {
    const update = vi
      .fn<TeamMeetingsClient["update"]>()
      .mockRejectedValueOnce(stale)
      .mockResolvedValueOnce(meetingDetail({ version: 7 }));
    const detail = vi
      .fn<TeamMeetingsClient["detail"]>()
      .mockResolvedValueOnce(meetingDetail())
      .mockResolvedValueOnce(meetingDetail({ version: 6, durationMinutes: 30 }));
    setup(mockClient({ update, detail }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit details" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Renamed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Someone else changed this meeting");
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Duration in minutes (optional)")).toHaveValue(30)
    );
    expect(screen.getByLabelText("Title")).toHaveValue("Renamed");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1][1]).toMatchObject({
      title: "Renamed",
      durationMinutes: 30,
      expectedVersion: 6,
    });
  });

  it("keeps the details as they are sent while they are being saved", async () => {
    let finish: (meeting: TeamMeetingDetail) => void = () => undefined;
    const update = vi
      .fn<TeamMeetingsClient["update"]>()
      .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
      .mockRejectedValueOnce(stale);
    setup(mockClient({ update }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit details" }));
    await screen.findByRole("checkbox", { name: "Ben" });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(screen.getByLabelText("Title")).toBeDisabled());
    expect(screen.getByLabelText("Date and time")).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Ben" })).toBeDisabled();
    finish(meetingDetail({ version: 5 }));
    await waitFor(() => expect(screen.queryByLabelText("Title")).not.toBeInTheDocument());

    // After a refused save the fields can be used again.
    fireEvent.click(screen.getByRole("button", { name: "Edit details" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByLabelText("Title")).toBeEnabled();
  });

  it("keeps an agenda item as it is sent, and the keyboard in it after a refusal", async () => {
    let refuse: (reason: unknown) => void = () => undefined;
    const updateItem = vi
      .fn<TeamMeetingsClient["updateItem"]>()
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (refuse = reject)));
    setup(mockClient({ updateItem }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit: Budget review" }));
    const form = within(screen.getByRole("form", { name: "Edit item" }));
    const title = form.getByLabelText("Item");
    title.focus();
    fireEvent.submit(screen.getByRole("form", { name: "Edit item" }));
    await waitFor(() => expect(title).toBeDisabled());
    expect(form.getByLabelText("Notes (optional)")).toBeDisabled();
    refuse(new Error("offline"));
    expect(await form.findByRole("alert")).toBeInTheDocument();
    expect(title).toBeEnabled();
    expect(title).toHaveFocus();
  });

  it("keeps an edited link whole when someone else changed its kind", async () => {
    const latest = meetingDetail({
      version: 7,
      agenda: [
        agendaItem({
          link: { kind: "document", id: "doc-9", status: "available", title: "Handbook" },
        }),
      ],
    });
    const updateItem = vi
      .fn<TeamMeetingsClient["updateItem"]>()
      .mockRejectedValueOnce(stale)
      .mockResolvedValueOnce(latest);
    const detail = vi
      .fn<TeamMeetingsClient["detail"]>()
      .mockResolvedValueOnce(meetingDetail())
      .mockResolvedValueOnce(latest);
    setup(mockClient({ updateItem, detail }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit: Budget review" }));
    const form = () => within(screen.getByRole("form", { name: "Edit item" }));
    fireEvent.change(form().getByDisplayValue("procedure-budget"), {
      target: { value: "procedure-travel" },
    });
    fireEvent.click(form().getByRole("button", { name: "Save item" }));
    await form().findByRole("alert");
    fireEvent.click(form().getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(form().queryByRole("alert")).not.toBeInTheDocument());
    fireEvent.click(form().getByRole("button", { name: "Save item" }));
    await waitFor(() => expect(updateItem).toHaveBeenCalledTimes(2));
    expect(updateItem.mock.calls[1][2].link).toEqual({
      kind: "procedure",
      id: "procedure-travel",
    });
  });

  it("combines the people both sides added and removed", () => {
    const noor = { staffId: nextMeetingId, displayName: "Noor", archived: false };
    const baseline = meetingDetail();
    const values = { ...meetingFormValues(baseline), participantStaffIds: [benId, officeItemId] };
    const latest = meetingDetail({ participants: [lena, ben, baseline.participants[2], noor] });
    expect(rebaseMeetingValues(baseline, values, latest).participantStaffIds).toEqual([
      benId,
      nextMeetingId,
      officeItemId,
    ]);
    // Someone the other side took off stays off.
    const withoutBen = meetingDetail({ participants: [lena, baseline.participants[2]] });
    expect(rebaseMeetingValues(baseline, values, withoutBen).participantStaffIds).toEqual([
      officeItemId,
    ]);
  });

  it("keeps both organizers on the meeting when a handover meets another edit", () => {
    const baseline = meetingDetail();
    const handedOver = meetingDetail({ organizer: ben });
    const renamed = { ...meetingFormValues(baseline), title: "Renamed" };
    expect(rebaseMeetingValues(baseline, renamed, handedOver)).toMatchObject({
      title: "Renamed",
      organizerStaffId: benId,
      participantStaffIds: [lenaId, miraId],
    });
    const handingOver = {
      ...meetingFormValues(baseline),
      organizerStaffId: benId,
      participantStaffIds: [benId, miraId, lenaId],
    };
    const again = meetingDetail({ version: 9 });
    // Ben attended before he was named, so he stays listed in case the choice is undone.
    expect(rebaseMeetingValues(baseline, handingOver, again)).toMatchObject({
      organizerStaffId: benId,
      participantStaffIds: [lenaId, benId, miraId],
    });
    // Someone who was only tried as organizer is not invited by it.
    const tried = { ...handingOver, organizerStaffId: nextMeetingId };
    expect(rebaseMeetingValues(baseline, tried, again).participantStaffIds).toEqual([
      lenaId,
      benId,
      miraId,
    ]);
  });

  it("brings a participant back when naming them organizer is undone after a reload", async () => {
    const managed = (overrides: Partial<TeamMeetingDetail> = {}) =>
      meetingDetail({ access: { ...meetingDetail().access, canManage: true }, ...overrides });
    const update = vi
      .fn<TeamMeetingsClient["update"]>()
      .mockRejectedValueOnce(stale)
      .mockResolvedValueOnce(managed({ version: 7 }));
    const detail = vi
      .fn<TeamMeetingsClient["detail"]>()
      .mockResolvedValueOnce(managed())
      .mockResolvedValueOnce(managed({ version: 6, durationMinutes: 30 }));
    setup(mockClient({ update, detail }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit details" }));
    await screen.findByRole("checkbox", { name: "Ben" });
    fireEvent.change(screen.getByLabelText("Organizer"), { target: { value: benId } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Duration in minutes (optional)")).toHaveValue(30)
    );
    expect(screen.getByLabelText("Organizer")).toHaveValue(benId);
    fireEvent.change(screen.getByLabelText("Organizer"), { target: { value: lenaId } });
    expect(screen.getByRole("checkbox", { name: "Ben" })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1][1]).toMatchObject({
      organizerStaffId: lenaId,
      participantStaffIds: [lenaId, benId, miraId],
    });
  });

  it("sends the stored start while the shown time is unchanged", () => {
    const startsAt = "2027-10-31T01:30:45.000Z";
    const values = meetingFormValues(meetingDetail({ startsAt }));
    expect(meetingFields(values, startsAt)?.startsAt).toBe(startsAt);
    const moved = { ...values, startsAt: toLocalInput("2027-11-02T10:00:00.000Z") };
    expect(meetingFields(moved, startsAt)?.startsAt).toBe("2027-11-02T10:00:00.000Z");
  });

  it("starts the next meeting and opens it", async () => {
    const copy = vi
      .fn<TeamMeetingsClient["copy"]>()
      .mockResolvedValueOnce(meetingDetail({ id: nextMeetingId, previousMeetingId: meetingId }));
    setup(mockClient({ copy }));
    fireEvent.click(await screen.findByRole("button", { name: "Start next meeting" }));
    const dialog = within(screen.getByRole("dialog", { name: "Start next meeting" }));
    expect(dialog.getByText(/every agenda item that is not done/)).toBeInTheDocument();
    fireEvent.change(dialog.getByLabelText("Date and time of the next meeting"), {
      target: { value: "" },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Start next meeting" }));
    expect(dialog.getByRole("alert")).toHaveTextContent("Enter the date and time");
    expect(copy).not.toHaveBeenCalled();
    fireEvent.change(dialog.getByLabelText("Date and time of the next meeting"), {
      target: { value: "2027-02-08T10:00" },
    });
    fireEvent.change(dialog.getByLabelText(/^Title/), { target: { value: " Weekly sync 6 " } });
    fireEvent.click(dialog.getByRole("button", { name: "Start next meeting" }));
    expect(await screen.findByText("Other meeting opened")).toBeInTheDocument();
    expect(copy).toHaveBeenCalledWith(
      meetingId,
      { startsAt: new Date("2027-02-08T10:00").toISOString(), title: "Weekly sync 6" },
      expect.any(String)
    );
  });

  it.each([
    [404, { code: "TeamMeetings:MEETING_NOT_FOUND" }, "not one of its participants"],
    [403, undefined, "do not have access to meetings"],
  ])("shows a closed state for %i without any meeting content", async (status, body, message) => {
    setup(mockClient({ detail: vi.fn(async () => Promise.reject({ status, body })) }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("link", { name: "All meetings" })).toHaveAttribute(
      "href",
      "/team-meetings"
    );
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Agenda" })).not.toBeInTheDocument();
  });

  it("retries a failed load and clears the meeting when access is lost", async () => {
    const detail = vi
      .fn<TeamMeetingsClient["detail"]>()
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValueOnce(meetingDetail());
    const acceptItem = vi.fn<TeamMeetingsClient["acceptItem"]>().mockRejectedValueOnce({
      status: 404,
      body: { code: "TeamMeetings:MEETING_NOT_FOUND" },
    });
    setup(mockClient({ detail, acceptItem }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load meetings.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    fireEvent.click(await screen.findByRole("button", { name: "Accept: Office move" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("not one of its participants");
    expect(screen.queryByText("Weekly sync")).not.toBeInTheDocument();
    expect(screen.queryByText("Budget review")).not.toBeInTheDocument();
  });

  it("keeps the meeting on screen when a single change is refused", async () => {
    const acceptItem = vi.fn<TeamMeetingsClient["acceptItem"]>().mockRejectedValueOnce({
      status: 403,
      body: { code: "TeamMeetings:NOT_ALLOWED" },
    });
    setup(mockClient({ acceptItem }));
    fireEvent.click(await screen.findByRole("button", { name: "Accept: Office move" }));
    expect(await agenda().findByRole("alert")).toHaveTextContent("can no longer make this change");
    expect(agenda().getByRole("button", { name: "Reload" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Weekly sync" })).toBeInTheDocument();
  });

  it("opens a linked document through Documents and names no one's missing profile", async () => {
    const documentUrl = vi
      .fn<TeamMeetingsClient["documentUrl"]>()
      .mockRejectedValueOnce({ status: 403 });
    const withDocument = agendaItem({
      link: { kind: "document", id: "document-7", status: "available", title: "" },
      owner: { ...lena, displayName: "", archived: true },
    });
    setup(
      mockClient({
        documentUrl,
        detail: vi.fn(async () => meetingDetail({ agenda: [withDocument] })),
      })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Document: Untitled document" }));
    expect(await agenda().findByRole("alert")).toHaveTextContent("could not be opened");
    expect(documentUrl).toHaveBeenCalledWith("document-7");
    expect(agenda().getByText("Led by Former staff member (Archived)")).toBeInTheDocument();
    expect(agenda().queryByText(/document-7/)).not.toBeInTheDocument();
  });

  it("explains a missing meeting in German", async () => {
    setup(mockClient({ detail: vi.fn(async () => Promise.reject({ status: 404 })) }), "de");
    expect(await screen.findByRole("alert")).toHaveTextContent("Sie nehmen nicht daran teil");
    expect(screen.queryByRole("button", { name: "Erneut versuchen" })).not.toBeInTheDocument();
  });
});
