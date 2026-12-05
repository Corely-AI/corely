import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { RosterList } from "./roster-list";
import { mockClient, periodId, rosterView, summary } from "./shifts-fixtures";
import type { ShiftsClient } from "./shifts-client";

function setup(client: ShiftsClient, locale = "en") {
  render(
    <MemoryRouter initialEntries={["/shifts/rosters"]}>
      <Routes>
        <Route
          path="/shifts/rosters"
          element={<RosterList client={client} locale={locale} defaultTimezone="Europe/Berlin" />}
        />
        <Route path="/shifts/rosters/:id" element={<p>Detail opened</p>} />
      </Routes>
    </MemoryRouter>
  );
}

describe("Roster list", () => {
  it("lists rosters with status, unpublished changes and open shift counts", async () => {
    setup(mockClient());
    expect(await screen.findByRole("link", { name: "Week 50" })).toHaveAttribute(
      "href",
      `/shifts/rosters/${periodId}`
    );
    const table = within(screen.getByRole("table"));
    expect(table.getByText("Draft")).toBeInTheDocument();
    expect(table.getByText("Unpublished changes")).toBeInTheDocument();
    expect(table.getByText("2 · 1 open")).toBeInTheDocument();
    expect(screen.getByText(/not customer bookings or recorded working time/)).toBeInTheDocument();
  });

  it("validates the create form locally and keeps the retry key after a failure", async () => {
    const periodCommand = vi
      .fn<ShiftsClient["periodCommand"]>()
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValueOnce(rosterView());
    const client = mockClient({ periodCommand });
    setup(client);
    fireEvent.click(await screen.findByRole("button", { name: "New roster" }));
    fireEvent.change(screen.getByLabelText("Roster name"), { target: { value: "Week 50" } });
    fireEvent.change(screen.getByLabelText("First day"), { target: { value: "2026-12-07" } });
    fireEvent.change(screen.getByLabelText("Last day (inclusive)"), {
      target: { value: "2027-01-31" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create roster" }));
    expect(screen.getByRole("alert")).toHaveTextContent("at most 31 days");
    expect(periodCommand).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Last day (inclusive)"), {
      target: { value: "2026-12-13" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create roster" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your input is kept");
    expect(screen.getByLabelText("Roster name")).toHaveValue("Week 50");
    fireEvent.click(screen.getByRole("button", { name: "Create roster" }));
    expect(await screen.findByText("Detail opened")).toBeInTheDocument();
    const [first, second] = periodCommand.mock.calls;
    expect(first[3]).toBe(second[3]);
    expect(first.slice(0, 3)).toEqual([
      "POST",
      "/periods",
      {
        name: "Week 50",
        timezone: "Europe/Berlin",
        startDate: "2026-12-07",
        endDate: "2026-12-13",
      },
    ]);
  });

  it("hides creation for read-only users and shows the empty state", async () => {
    setup(
      mockClient({
        listPeriods: vi.fn(async () => ({
          items: [],
          total: 0,
          page: 1,
          pageSize: 25,
          access: { canManage: false, canPublish: false },
        })),
      })
    );
    expect(await screen.findByRole("heading", { name: "No rosters yet" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New roster" })).not.toBeInTheDocument();
  });

  it("shows denied and retryable error states", async () => {
    setup(mockClient({ listPeriods: vi.fn(async () => Promise.reject({ status: 403 })) }));
    expect(await screen.findByRole("alert")).toHaveTextContent("do not have access");
  });

  it("retries after a load failure", async () => {
    const listPeriods = vi
      .fn<ShiftsClient["listPeriods"]>()
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValueOnce({
        items: [
          summary({ status: "PUBLISHED", publishedVersion: 2, hasUnpublishedChanges: false }),
        ],
        total: 1,
        page: 1,
        pageSize: 25,
        access: { canManage: false, canPublish: false },
      });
    setup(mockClient({ listPeriods }));
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByText("Version 2")).toBeInTheDocument());
  });

  it.each([
    ["de", "Dienstpläne", "Neuer Dienstplan"],
    ["vi", "Lịch ca", "Lịch ca mới"],
  ])("renders copy in %s", async (locale, title, action) => {
    setup(mockClient(), locale);
    expect(await screen.findByRole("heading", { level: 1, name: title })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: action })).toBeInTheDocument();
  });
});
