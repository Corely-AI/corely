import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { MeetingCreate } from "./meeting-create";
import { MeetingList } from "./meeting-list";
import {
  benId,
  lenaId,
  meetingDetail,
  meetingId,
  meetingList,
  meetingSummary,
  mockClient,
  nextMeetingId,
} from "./team-meetings-fixtures";
import type { TeamMeetingsClient } from "./team-meetings-client";
import { formatInstant } from "./team-meetings-copy";

function setup(client: TeamMeetingsClient, locale = "en", path = "/team-meetings") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/team-meetings" element={<MeetingList client={client} locale={locale} />} />
        <Route
          path="/team-meetings/new"
          element={<MeetingCreate client={client} locale={locale} />}
        />
        <Route path="/team-meetings/:id" element={<p>Meeting opened</p>} />
      </Routes>
    </MemoryRouter>
  );
}

describe("Meeting list", () => {
  it("lists meetings with time, organizer, participants and open agenda items", async () => {
    setup(mockClient());
    expect(await screen.findByRole("link", { name: "Weekly sync" })).toHaveAttribute(
      "href",
      `/team-meetings/${meetingId}`
    );
    const table = within(screen.getByRole("table"));
    const [, weekly, planning] = table.getAllByRole("row");
    expect(within(weekly).getByText(formatInstant("2027-02-01T09:00:00.000Z", "en"))).toBeVisible();
    expect(within(weekly).getByText("45 min")).toBeInTheDocument();
    expect(within(weekly).getByText("Lena")).toBeInTheDocument();
    expect(within(weekly).getByText("3 of 5 open")).toBeInTheDocument();
    expect(within(planning).getByText("No items")).toBeInTheDocument();
    expect(within(planning).getByText("Archived")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New meeting" })).toHaveAttribute(
      "href",
      "/team-meetings/new"
    );
  });

  it("leads to the search over past decisions, also from an empty list", async () => {
    setup(mockClient({ list: vi.fn(async () => meetingList({ items: [], total: 0 })) }));
    expect(await screen.findByText("No upcoming meetings")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Find a decision" })).toHaveAttribute(
      "href",
      "/team-meetings/decisions"
    );
  });

  it("marks closed meetings and shows how many decisions and follow-up tasks each has", async () => {
    setup(
      mockClient({
        list: vi.fn(async () =>
          meetingList({
            items: [
              meetingSummary({ status: "CLOSED", decisionCount: 4, actionCount: 2 }),
              meetingSummary({ id: nextMeetingId, title: "Quarter planning" }),
            ],
          })
        ),
      })
    );
    const table = within(await screen.findByRole("table"));
    const [header, closed, open] = table.getAllByRole("row");
    expect(
      within(header)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent)
    ).toEqual([
      "Meeting",
      "When",
      "Organizer",
      "Participants",
      "Agenda",
      "Decisions",
      "Follow-up tasks",
      "Actions",
    ]);
    expect(within(closed).getByText("Closed")).toBeInTheDocument();
    const counts = (row: HTMLElement) =>
      within(row)
        .getAllByRole("cell")
        .slice(5, 7)
        .map((cell) => cell.textContent);
    expect(counts(closed)).toEqual(["4", "2"]);
    expect(within(open).queryByText("Closed")).not.toBeInTheDocument();
    expect(counts(open)).toEqual(["0", "0"]);
  });

  it("searches and filters on the server and resets to the first page", async () => {
    const list = vi.fn<TeamMeetingsClient["list"]>(async () => meetingList({ total: 60 }));
    setup(mockClient({ list }));
    await screen.findByRole("table");
    expect(list.mock.lastCall?.[0]).toEqual({ q: "", when: "upcoming", page: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(list.mock.lastCall?.[0].page).toBe(2));
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "sync" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(list.mock.lastCall?.[0]).toMatchObject({ q: "sync", page: 1 }));
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "past" } });
    await waitFor(() =>
      expect(list.mock.lastCall?.[0]).toEqual({ q: "sync", when: "past", page: 1 })
    );
  });

  it("tells an empty list from an empty search result", async () => {
    const list = vi.fn<TeamMeetingsClient["list"]>(async (filter) =>
      filter.q || filter.when === "past" ? meetingList({ items: [], total: 0 }) : meetingList()
    );
    setup(mockClient({ list }));
    await screen.findByRole("table");
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "past" } });
    expect(await screen.findByText("No past meetings")).toBeInTheDocument();
    expect(screen.getByText("Meetings you organize or attend appear here.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "missing" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("No meetings match your search")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "upcoming" } });
    fireEvent.click(await screen.findByRole("button", { name: "Clear search" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.getByLabelText("Search")).toHaveValue("");
  });

  it("offers the first meeting from an empty list", async () => {
    setup(mockClient({ list: vi.fn(async () => meetingList({ items: [], total: 0 })) }));
    expect(await screen.findByText("No upcoming meetings")).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "New meeting" })).toHaveLength(1);
  });

  it("explains why an account without a staff profile cannot create a meeting", async () => {
    setup(
      mockClient({
        list: vi.fn(async () =>
          meetingList({
            items: [],
            total: 0,
            access: { canManage: false, canCreate: false },
            viewerStaffId: null,
          })
        ),
      })
    );
    expect(await screen.findByText("No upcoming meetings")).toBeInTheDocument();
    expect(screen.getByText(/not linked to a staff profile/)).toBeInTheDocument();
    expect(screen.getByText("Meetings you attend appear here.")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "New meeting" })).not.toBeInTheDocument();
  });

  it("shows a load error with a retry", async () => {
    const list = vi
      .fn<TeamMeetingsClient["list"]>()
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValueOnce(meetingList());
    setup(mockClient({ list }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load meetings.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("clears the list when access is denied and localizes the page", async () => {
    setup(mockClient({ list: vi.fn(async () => Promise.reject({ status: 403 })) }), "de");
    expect(await screen.findByRole("alert")).toHaveTextContent("keinen Zugriff");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Besprechungen" })).toBeInTheDocument();
  });
});

describe("Meeting create", () => {
  const fill = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const open = (client: TeamMeetingsClient) => setup(client, "en", "/team-meetings/new");

  it("creates a meeting organized by the reader and keeps the retry key", async () => {
    const create = vi
      .fn<TeamMeetingsClient["create"]>()
      .mockRejectedValueOnce({ status: 503 })
      .mockResolvedValueOnce(meetingDetail());
    open(mockClient({ create }));
    fireEvent.click(await screen.findByRole("button", { name: "Create meeting" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a title, a date and time");
    expect(create).not.toHaveBeenCalled();

    // A member organizes their own meeting: the organizer is shown, not chosen.
    expect(screen.queryByRole("combobox", { name: "Organizer" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Organizer")).toHaveTextContent("Lena");
    expect(screen.queryByRole("checkbox", { name: "Lena" })).not.toBeInTheDocument();

    fill("Title", "  Weekly sync ");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fill("Date and time", "2027-02-01T10:00");
    fill("Duration in minutes (optional)", "45");
    fireEvent.click(screen.getByRole("checkbox", { name: "Ben" }));
    fireEvent.click(screen.getByRole("button", { name: "Create meeting" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your input is kept");
    expect(screen.getByLabelText("Title")).toHaveValue("  Weekly sync ");
    fireEvent.click(screen.getByRole("button", { name: "Create meeting" }));
    expect(await screen.findByText("Meeting opened")).toBeInTheDocument();

    const [first, second] = create.mock.calls;
    expect(first[0]).toEqual({
      title: "Weekly sync",
      startsAt: new Date("2027-02-01T10:00").toISOString(),
      durationMinutes: 45,
      organizerStaffId: lenaId,
      participantStaffIds: [lenaId, benId],
    });
    expect(second[1]).toBe(first[1]);
  });

  it("lets a meeting manager name another organizer", async () => {
    const create = vi.fn<TeamMeetingsClient["create"]>(async () => meetingDetail());
    open(
      mockClient({
        create,
        list: vi.fn(async () =>
          meetingList({ access: { canManage: true, canCreate: true }, viewerStaffId: null })
        ),
      })
    );
    const organizer = await screen.findByRole("combobox", { name: "Organizer" });
    fill("Title", "Quarter planning");
    fill("Date and time", "2027-03-01T14:30");
    fireEvent.click(screen.getByRole("button", { name: "Create meeting" }));
    expect(screen.getByRole("alert")).toHaveTextContent("an organizer");
    fireEvent.change(organizer, { target: { value: benId } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Lena" }));
    fireEvent.click(screen.getByRole("button", { name: "Create meeting" }));
    await screen.findByText("Meeting opened");
    expect(create.mock.calls[0][0]).toMatchObject({
      durationMinutes: null,
      organizerStaffId: benId,
      participantStaffIds: [benId, lenaId],
    });
  });

  it("explains a refused participant and uses a new key once the input changes", async () => {
    const create = vi
      .fn<TeamMeetingsClient["create"]>()
      .mockRejectedValueOnce({ status: 400, body: { code: "TeamMeetings:STAFF_UNAVAILABLE" } })
      .mockResolvedValueOnce(meetingDetail());
    open(mockClient({ create }));
    await screen.findByRole("button", { name: "Create meeting" });
    fill("Title", "Weekly sync");
    fill("Date and time", "2027-02-01T10:00");
    fireEvent.click(screen.getByRole("checkbox", { name: "Ben" }));
    fireEvent.click(screen.getByRole("button", { name: "Create meeting" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no longer an active staff member");
    fireEvent.click(screen.getByRole("checkbox", { name: "Ben" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create meeting" }));
    await screen.findByText("Meeting opened");
    expect(create.mock.calls[1][0].participantStaffIds).toEqual([lenaId]);
    expect(create.mock.calls[1][1]).not.toBe(create.mock.calls[0][1]);
  });

  it("offers no form without a staff profile or without access", async () => {
    open(
      mockClient({
        list: vi.fn(async () =>
          meetingList({ access: { canManage: false, canCreate: false }, viewerStaffId: null })
        ),
      })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("not linked to a staff profile");
    expect(screen.queryByLabelText("Title")).not.toBeInTheDocument();
  });

  it("shows the denied state when the module is not available", async () => {
    open(mockClient({ staffOptions: vi.fn(async () => Promise.reject({ status: 403 })) }));
    expect(await screen.findByRole("alert")).toHaveTextContent("do not have access to meetings");
    expect(screen.queryByLabelText("Title")).not.toBeInTheDocument();
  });
});
