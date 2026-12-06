import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { RosterList } from "./roster-list";
import { mockClient, periodId, rosterView, summary } from "./shifts-fixtures";
import type { ShiftsClient } from "./shifts-client";

function setup(client: ShiftsClient, locale = "en") {
  render(
    <MemoryRouter initialEntries={["/shifts/rosters"]}>
      <Link to="/other-workspace">Other workspace</Link>
      <Routes>
        <Route path="/other-workspace" element={<p>Other workspace opened</p>} />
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
      .mockRejectedValueOnce({ status: 503 })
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
    fireEvent.change(screen.getByLabelText("Roster name"), {
      target: { value: "Alternate draft" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create roster" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your input is kept");
    fireEvent.change(screen.getByLabelText("Roster name"), { target: { value: "Week 50" } });
    fireEvent.click(screen.getByRole("button", { name: "Create roster" }));
    expect(await screen.findByText("Detail opened")).toBeInTheDocument();
    const [first, second, replay] = periodCommand.mock.calls;
    expect(first[3]).not.toBe(second[3]);
    expect(first[3]).toBe(replay[3]);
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

  it("keeps the active view when a create completes after leaving the roster list", async () => {
    let finishCreate: (view: ReturnType<typeof rosterView>) => void = () => undefined;
    const periodCommand = vi.fn<ShiftsClient["periodCommand"]>().mockImplementation(
      () =>
        new Promise((resolve) => {
          finishCreate = resolve;
        })
    );
    setup(mockClient({ periodCommand }));
    fireEvent.click(await screen.findByRole("button", { name: "New roster" }));
    fireEvent.change(screen.getByLabelText("Roster name"), {
      target: { value: "Leaving workspace" },
    });
    fireEvent.change(screen.getByLabelText("First day"), { target: { value: "2026-12-07" } });
    fireEvent.change(screen.getByLabelText("Last day (inclusive)"), {
      target: { value: "2026-12-13" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create roster" }));
    await waitFor(() => expect(periodCommand).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("link", { name: "Other workspace" }));
    await screen.findByText("Other workspace opened");
    await act(async () => finishCreate(rosterView()));
    expect(screen.getByText("Other workspace opened")).toBeInTheDocument();
    expect(screen.queryByText("Detail opened")).not.toBeInTheDocument();
  });

  it("keeps Previous available when a later page has emptied", async () => {
    const listPeriods = vi
      .fn<ShiftsClient["listPeriods"]>()
      .mockResolvedValueOnce({
        items: [summary()],
        total: 26,
        page: 1,
        pageSize: 25,
        access: { canManage: false, canPublish: false },
      })
      .mockResolvedValueOnce({
        items: [],
        total: 25,
        page: 2,
        pageSize: 25,
        access: { canManage: false, canPublish: false },
      })
      .mockResolvedValueOnce({
        items: [summary()],
        total: 25,
        page: 1,
        pageSize: 25,
        access: { canManage: false, canPublish: false },
      });
    setup(mockClient({ listPeriods }));
    fireEvent.click(await screen.findByRole("button", { name: "Next" }));
    await screen.findByRole("heading", { name: "No rosters yet" });
    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    expect(await screen.findByRole("link", { name: "Week 50" })).toBeInTheDocument();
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
