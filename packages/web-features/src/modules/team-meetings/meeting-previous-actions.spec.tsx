import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { MeetingDetail } from "./meeting-detail";
import {
  action,
  meetingDetail,
  meetingId,
  mockClient,
  previousActions,
  previousMeetingId,
  taskId,
} from "./team-meetings-fixtures";
import type { TeamMeetingsClient } from "./team-meetings-client";
import { formatInstant } from "./team-meetings-copy";

function setup(client: TeamMeetingsClient, locale = "en") {
  render(
    <MemoryRouter initialEntries={[`/team-meetings/${meetingId}`]}>
      <MeetingDetail client={client} meetingId={meetingId} locale={locale} />
    </MemoryRouter>
  );
}
const continued = () => vi.fn(async () => meetingDetail({ previousMeetingId }));
const title = "Open from the previous meeting";
const section = async () => within(await screen.findByRole("region", { name: title }));

describe("Open follow-up of the previous meeting", () => {
  it("lists the tasks that are still open, as Tasks reports them", async () => {
    const open = vi.fn<TeamMeetingsClient["previousActions"]>(async () => previousActions());
    setup(mockClient({ detail: continued(), previousActions: open }));
    const region = await section();
    expect(open).toHaveBeenCalledWith(meetingId, expect.any(AbortSignal));
    expect(
      region.getByText(
        `Follow-up tasks of “Weekly sync” (${formatInstant("2027-01-25T09:00:00.000Z", "en")}) that are still open in Tasks.`
      )
    ).toBeInTheDocument();
    expect(region.getByRole("link", { name: "Previous meeting" })).toHaveAttribute(
      "href",
      `/team-meetings/${previousMeetingId}`
    );
    const [task] = region.getAllByRole("listitem");
    expect(within(task).getByRole("link", { name: "Book the temp" })).toHaveAttribute(
      "href",
      `/tasks?task=${taskId}`
    );
    expect(within(task).getByText("Open")).toBeInTheDocument();
    expect(
      within(task).getByText(
        `Assigned to Ben · Due ${formatInstant("2027-02-05T16:00:00.000Z", "en")}`
      )
    ).toBeInTheDocument();
    // Nothing was copied: this meeting's own follow-up is still empty.
    expect(
      within(screen.getByRole("region", { name: "Follow-up tasks" })).getByText(
        "No follow-up tasks yet."
      )
    ).toBeInTheDocument();
  });

  it("shows nothing for an empty answer and asks nothing without a previous meeting", async () => {
    const empty = vi.fn<TeamMeetingsClient["previousActions"]>(async () =>
      previousActions({ items: [] })
    );
    setup(mockClient({ detail: continued(), previousActions: empty }));
    await screen.findByRole("heading", { name: "Weekly sync" });
    await waitFor(() => expect(empty).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: title })).not.toBeInTheDocument();
  });

  it("does not ask when the meeting continues no other meeting", async () => {
    const open = vi.fn<TeamMeetingsClient["previousActions"]>(async () => previousActions());
    setup(mockClient({ previousActions: open }));
    await screen.findByRole("heading", { name: "Weekly sync" });
    await screen.findByText("No follow-up tasks yet.");
    expect(open).not.toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: title })).not.toBeInTheDocument();
  });

  it("shows nothing to someone who may not open the previous meeting", async () => {
    const none = vi.fn<TeamMeetingsClient["previousActions"]>(async () =>
      previousActions({ previous: null, items: [] })
    );
    setup(mockClient({ detail: continued(), previousActions: none }));
    await screen.findByRole("heading", { name: "Weekly sync" });
    await waitFor(() => expect(none).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: title })).not.toBeInTheDocument();
  });

  it("says how many tasks the reader cannot see in Tasks, without naming them", async () => {
    setup(
      mockClient({
        detail: continued(),
        previousActions: vi.fn(async () => previousActions({ items: [], unavailableCount: 2 })),
      })
    );
    const region = await section();
    expect(
      region.getByText("Follow-up tasks of the previous meeting that you cannot see in Tasks: 2")
    ).toBeInTheDocument();
    expect(region.queryByRole("listitem")).not.toBeInTheDocument();
  });

  it("keeps the meeting usable when the request fails, and retries", async () => {
    const open = vi
      .fn<TeamMeetingsClient["previousActions"]>()
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValueOnce(previousActions({ items: [action()] }));
    setup(mockClient({ detail: continued(), previousActions: open }));
    const region = await section();
    expect(
      region.getByText("Could not load the open follow-up tasks of the previous meeting.")
    ).toBeInTheDocument();
    // The failure is a note, not an error of the page: the meeting is complete below it.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add item" })).toBeEnabled();
    fireEvent.click(region.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("link", { name: "Book the temp" })).toBeInTheDocument();
  });

  it.each([
    ["de", "Offen aus der vorherigen Besprechung", "Vorherige Besprechung"],
    ["vi", "Còn mở từ cuộc họp trước", "Cuộc họp trước"],
  ])("names the section in %s", async (locale, name, link) => {
    setup(
      mockClient({ detail: continued(), previousActions: vi.fn(async () => previousActions()) }),
      locale
    );
    const region = within(await screen.findByRole("region", { name }));
    expect(region.getByRole("link", { name: link })).toBeInTheDocument();
    expect(region.getByRole("link", { name: "Book the temp" })).toBeInTheDocument();
  });
});
