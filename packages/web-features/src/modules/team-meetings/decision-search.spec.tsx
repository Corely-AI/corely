import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { DecisionSearch, decisionDayRange } from "./decision-search";
import {
  benId,
  correctionId,
  decisionHit,
  decisionId,
  decisionSearch,
  lena,
  meetingId,
  mockClient,
  nextMeetingId,
} from "./team-meetings-fixtures";
import type { TeamMeetingsClient } from "./team-meetings-client";
import { formatInstant } from "./team-meetings-copy";

function setup(client: TeamMeetingsClient, locale = "en") {
  render(
    <MemoryRouter initialEntries={["/team-meetings/decisions"]}>
      <Routes>
        <Route
          path="/team-meetings/decisions"
          element={<DecisionSearch client={client} locale={locale} />}
        />
        <Route path="/team-meetings" element={<p>Meeting list opened</p>} />
        <Route path="/team-meetings/:id" element={<p>Meeting opened</p>} />
      </Routes>
    </MemoryRouter>
  );
}
const results = async () => within(await screen.findByRole("list", { name: "Decisions" }));
const entries = async () => (await results()).getAllByRole("listitem");
const change = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const search = () => fireEvent.click(screen.getByRole("button", { name: "Search" }));

/** Lena's correction of Ben's decision, as a second entry of the same meeting. */
const correctionHit = () =>
  decisionHit({
    decisionId: correctionId,
    text: "Two temps, not one",
    recordedBy: lena,
    recordedAt: "2027-02-02T08:00:00.000Z",
    correctsDecisionId: decisionId,
  });

describe("Decision search", () => {
  it("searches at once without a filter and shows each decision with its meeting", async () => {
    const searchDecisions = vi.fn<TeamMeetingsClient["searchDecisions"]>(async () =>
      decisionSearch({
        items: [decisionHit(), decisionHit({ decisionId: correctionId, recordedBy: null })],
        total: 2,
      })
    );
    setup(mockClient({ searchDecisions }));
    expect(screen.getByRole("heading", { name: "Find a decision" })).toBeInTheDocument();
    const [first, second] = (await entries()).map((entry) => within(entry));
    expect(searchDecisions).toHaveBeenCalledWith({ q: "", page: 1 }, expect.any(AbortSignal));
    expect(first.getByText("Hire one temp for Friday")).toBeInTheDocument();
    expect(first.getByRole("link", { name: "Weekly sync" })).toHaveAttribute(
      "href",
      `/team-meetings/${meetingId}`
    );
    expect(first.getByText(formatInstant("2027-02-01T09:00:00.000Z", "en"))).toBeInTheDocument();
    expect(first.getByText(/Agenda item: Budget review/)).toBeInTheDocument();
    expect(first.getByText(/Recorded by Ben/)).toHaveTextContent(
      formatInstant("2027-02-01T09:20:00.000Z", "en")
    );
    expect(first.queryByText("Corrected")).not.toBeInTheDocument();
    expect(first.queryByText("Correction")).not.toBeInTheDocument();
    // A manager without a staff profile recorded the second one.
    expect(second.getByText(/Recorded by a meeting manager/)).toBeInTheDocument();
    expect(screen.getByText("Page 1 of 1 · Entries found: 2")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All meetings" })).toHaveAttribute(
      "href",
      "/team-meetings"
    );
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
  });

  it("sends the text, whole days in the reader's time zone and the participant", async () => {
    const searchDecisions = vi.fn<TeamMeetingsClient["searchDecisions"]>(async () =>
      decisionSearch({ total: 60 })
    );
    setup(mockClient({ searchDecisions }));
    await results();
    const last = () => searchDecisions.mock.lastCall?.[0];
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(last()?.page).toBe(2));

    change("Search text", " temp ");
    change("Meetings from", "2027-02-01");
    change("Meetings until", "2027-02-03");
    await screen.findByRole("option", { name: "Ben" });
    change("Participant", benId);
    // Nothing is searched until the person asks for it.
    expect(searchDecisions).toHaveBeenCalledTimes(2);
    search();
    await waitFor(() => expect(searchDecisions).toHaveBeenCalledTimes(3));
    // The last day counts in full: the range ends where the day after it begins.
    expect(last()).toEqual({
      q: "temp",
      from: new Date(2027, 1, 1).toISOString(),
      to: new Date(2027, 1, 4).toISOString(),
      participantStaffId: benId,
      page: 1,
    });

    fireEvent.click(await screen.findByRole("button", { name: "Clear filters" }));
    await waitFor(() => expect(last()).toEqual({ q: "", page: 1 }));
    expect(screen.getByLabelText("Search text")).toHaveValue("");
    expect(screen.getByLabelText("Meetings from")).toHaveValue("");
    expect(screen.getByLabelText("Participant")).toHaveValue("");
  });

  it("searches one day, or an open-ended range", async () => {
    const searchDecisions = vi.fn<TeamMeetingsClient["searchDecisions"]>(async () =>
      decisionSearch()
    );
    setup(mockClient({ searchDecisions }));
    await results();
    change("Meetings from", "2027-02-01");
    change("Meetings until", "2027-02-01");
    search();
    await waitFor(() =>
      expect(searchDecisions.mock.lastCall?.[0]).toEqual({
        q: "",
        from: new Date(2027, 1, 1).toISOString(),
        to: new Date(2027, 1, 2).toISOString(),
        page: 1,
      })
    );
    change("Meetings from", "");
    search();
    await waitFor(() =>
      expect(searchDecisions.mock.lastCall?.[0]).toEqual({
        q: "",
        to: new Date(2027, 1, 2).toISOString(),
        page: 1,
      })
    );
  });

  it("refuses a range that ends before it starts, without a request", async () => {
    const searchDecisions = vi.fn<TeamMeetingsClient["searchDecisions"]>(async () =>
      decisionSearch()
    );
    setup(mockClient({ searchDecisions }));
    await results();
    change("Meetings from", "2027-02-03");
    change("Meetings until", "2027-02-01");
    search();
    expect(screen.getByRole("alert")).toHaveTextContent("The first day must not be after");
    expect(searchDecisions).toHaveBeenCalledTimes(1);
    change("Meetings until", "2027-02-03");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("marks a corrected entry and lets each entry of a correction lead to the other", async () => {
    setup(
      mockClient({
        searchDecisions: vi.fn(async () =>
          decisionSearch({
            items: [correctionHit(), decisionHit({ correctedByDecisionId: correctionId })],
            total: 2,
          })
        ),
      })
    );
    const [correcting, original] = await entries();
    expect(within(correcting).getByText("Correction")).toBeInTheDocument();
    expect(within(correcting).getByText(/Correction by Lena/)).toBeInTheDocument();
    expect(within(correcting).getByText(/Corrects this entry:/)).toBeInTheDocument();
    expect(within(original).getByText("Corrected")).toBeInTheDocument();
    // The outdated text stays readable, and says that it was corrected and by what.
    expect(within(original).getByText("Hire one temp for Friday")).toBeVisible();
    expect(within(original).getByText(/Corrected by a later entry:/)).toBeInTheDocument();
    fireEvent.click(within(original).getByRole("button", { name: "Two temps, not one" }));
    expect(correcting).toHaveFocus();
    fireEvent.click(within(correcting).getByRole("button", { name: "Hire one temp for Friday" }));
    expect(original).toHaveFocus();
  });

  it("still marks an entry whose correction is not among the results", async () => {
    setup(
      mockClient({
        searchDecisions: vi.fn(async () =>
          decisionSearch({
            items: [
              decisionHit({ correctedByDecisionId: correctionId }),
              decisionHit({
                decisionId: "8d1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f",
                meetingId: nextMeetingId,
                meetingTitle: "Quarter planning",
                correctsDecisionId: "9d1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f",
              }),
            ],
            total: 2,
          })
        ),
      })
    );
    const [original, correcting] = (await entries()).map((entry) => within(entry));
    expect(original.getByText("Corrected")).toBeInTheDocument();
    expect(
      original.getByText("Corrected by a later entry. Open the meeting to read the correction.")
    ).toBeInTheDocument();
    expect(original.queryByRole("button")).not.toBeInTheDocument();
    expect(original.getByRole("link", { name: "Weekly sync" })).toBeInTheDocument();
    expect(
      correcting.getByText("Corrects an earlier entry. Open the meeting to read both.")
    ).toBeInTheDocument();
    expect(correcting.getByRole("link", { name: "Quarter planning" })).toHaveAttribute(
      "href",
      `/team-meetings/${nextMeetingId}`
    );
  });

  it("tells a record without decisions from a search without results", async () => {
    const searchDecisions = vi.fn<TeamMeetingsClient["searchDecisions"]>(async () =>
      decisionSearch({ items: [], total: 0 })
    );
    setup(mockClient({ searchDecisions }));
    expect(await screen.findByText("No decisions yet")).toBeInTheDocument();
    expect(
      screen.getByText("Decisions of the meetings you organize or attend appear here.")
    ).toBeInTheDocument();
    change("Search text", "missing");
    search();
    expect(await screen.findByText("No decisions match your search")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Clear filters" })).toHaveLength(2);
  });

  it("shows a load error with a retry and keeps working without the staff list", async () => {
    const searchDecisions = vi
      .fn<TeamMeetingsClient["searchDecisions"]>()
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValueOnce(decisionSearch());
    const staffOptions = vi.fn<TeamMeetingsClient["staffOptions"]>(async () =>
      Promise.reject({ status: 500 })
    );
    setup(mockClient({ searchDecisions, staffOptions }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the decisions.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await results()).toBeTruthy();
    expect(within(screen.getByLabelText("Participant")).getAllByRole("option")).toHaveLength(1);
  });

  it("shows the denied state in German, without results", async () => {
    setup(
      mockClient({ searchDecisions: vi.fn(async () => Promise.reject({ status: 403 })) }),
      "de"
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("keinen Zugriff");
    expect(screen.getByRole("heading", { name: "Beschluss suchen" })).toBeInTheDocument();
    expect(screen.queryByRole("search")).not.toBeInTheDocument();
  });

  it("localizes the filters and the correction markers in Vietnamese", async () => {
    setup(
      mockClient({
        searchDecisions: vi.fn(async () =>
          decisionSearch({ items: [decisionHit({ correctedByDecisionId: correctionId })] })
        ),
      }),
      "vi"
    );
    const [entry] = await screen.findAllByRole("listitem");
    expect(within(entry).getByText("Đã đính chính")).toBeInTheDocument();
    expect(screen.getByLabelText("Cuộc họp từ ngày")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Tìm quyết định" })).toBeInTheDocument();
  });
});

describe("decisionDayRange", () => {
  it("covers whole days in the browser's time zone, the last one included", () => {
    expect(decisionDayRange("2027-02-01", "2027-02-28")).toEqual({
      from: new Date(2027, 1, 1).toISOString(),
      to: new Date(2027, 2, 1).toISOString(),
    });
    expect(decisionDayRange("2027-12-31", "2027-12-31")).toEqual({
      from: new Date(2027, 11, 31).toISOString(),
      to: new Date(2028, 0, 1).toISOString(),
    });
    expect(decisionDayRange("", "")).toEqual({});
    expect(decisionDayRange("2027-02-01", "")).toEqual({
      from: new Date(2027, 1, 1).toISOString(),
    });
  });

  it("refuses an incomplete day, a day that does not exist and a reversed range", () => {
    expect(decisionDayRange("2027-02", "")).toBeNull();
    expect(decisionDayRange("2027-02-31", "")).toBeNull();
    expect(decisionDayRange("", "01.02.2027")).toBeNull();
    expect(decisionDayRange("2027-02-02", "2027-02-01")).toBeNull();
  });
});
