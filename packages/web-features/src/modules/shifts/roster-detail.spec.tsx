import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { RosterDetail } from "./roster-detail";
import { mockClient, periodId, rosterView, templateId } from "./shifts-fixtures";
import type { ShiftsClient } from "./shifts-client";

function setup(client: ShiftsClient, locale = "en") {
  render(
    <MemoryRouter>
      <RosterDetail client={client} periodId={periodId} locale={locale} />
    </MemoryRouter>
  );
  return client;
}

describe("Roster detail", () => {
  it("groups draft shifts by civil day with assignees, open shifts and overnight markers", async () => {
    setup(
      mockClient(
        {},
        {
          items: [
            {
              periodId,
              version: 1,
              publishedAt: "2026-12-04T09:00:00.000Z",
              publishedByUserId: "manager",
              sourceDraftVersion: 1,
              timezone: "Europe/Berlin",
              startDate: "2026-12-07",
              endDate: "2026-12-09",
              shiftCount: 1,
            },
          ],
        }
      )
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Week 50" })).toBeInTheDocument();
    const shifts = screen.getByRole("region", { name: "Shifts" });
    const days = within(shifts)
      .getAllByRole("listitem")
      .filter((item) => item.querySelector("h3"));
    expect(days).toHaveLength(3);
    expect(within(days[0]).getByText("Anna")).toBeInTheDocument();
    expect(within(days[0]).getByText("Opens the studio")).toBeInTheDocument();
    expect(within(days[1]).getByText("Open shift")).toBeInTheDocument();
    expect(within(days[1]).getByText("(ends next day)")).toBeInTheDocument();
    expect(within(days[2]).getByText("No shifts")).toBeInTheDocument();
    const history = screen.getByRole("region", { name: "Publication history" });
    expect(within(history).getByText("Version 1")).toBeInTheDocument();
  });

  it("adds a shift, keeps dialog values on failure and reuses the Idempotency-Key", async () => {
    const periodCommand = vi
      .fn<ShiftsClient["periodCommand"]>()
      .mockRejectedValueOnce({ status: 503 })
      .mockResolvedValueOnce(rosterView({ version: 4 }));
    setup(mockClient({ periodCommand }));
    fireEvent.click(await screen.findByRole("button", { name: "Add shift" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save shift" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("different start and end times");
    expect(periodCommand).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText("Position or role"), {
      target: { value: "Late desk" },
    });
    fireEvent.change(within(dialog).getByLabelText("Start"), { target: { value: "22:00" } });
    fireEvent.change(within(dialog).getByLabelText("End"), { target: { value: "02:00" } });
    expect(within(dialog).getByText("ends next day")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Assigned staff"), {
      target: { value: "staff-anna" },
    });
    expect(
      within(within(dialog).getByLabelText("Assigned staff")).queryByText(/Otto/)
    ).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save shift" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Your input is kept");
    expect(within(dialog).getByLabelText("Position or role")).toHaveValue("Late desk");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save shift" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const [first, second] = periodCommand.mock.calls;
    expect(first[3]).toBe(second[3]);
    expect(first.slice(0, 3)).toEqual([
      "POST",
      `/periods/${periodId}/shifts`,
      {
        version: 3,
        shift: {
          date: "2026-12-07",
          startTime: "22:00",
          endTime: "02:00",
          label: "Late desk",
          staffId: "staff-anna",
          note: null,
        },
      },
    ]);
    expect(screen.getByRole("status")).toHaveTextContent("Saved.");
  });

  it("shows a reload action on a stale version conflict", async () => {
    const client = setup(
      mockClient({ periodCommand: vi.fn(async () => Promise.reject({ status: 409 })) })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Publish version" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Someone changed this roster");
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(client.period).toHaveBeenCalledTimes(2));
  });

  it("publishes and refreshes the publication history", async () => {
    const publications = vi
      .fn<ShiftsClient["publications"]>()
      .mockResolvedValueOnce({ items: [] })
      .mockResolvedValueOnce({
        items: [
          {
            periodId,
            version: 1,
            publishedAt: "2026-12-05T10:00:00.000Z",
            publishedByUserId: "manager",
            sourceDraftVersion: 3,
            timezone: "Europe/Berlin",
            startDate: "2026-12-07",
            endDate: "2026-12-09",
            shiftCount: 2,
          },
        ],
      });
    const periodCommand = vi.fn(async () =>
      rosterView({
        status: "PUBLISHED",
        publishedVersion: 1,
        hasUnpublishedChanges: false,
        version: 4,
      })
    );
    setup(mockClient({ publications, periodCommand }));
    fireEvent.click(await screen.findByRole("button", { name: "Publish version" }));
    expect(await screen.findByText("Version 1")).toBeInTheDocument();
    expect(periodCommand).toHaveBeenCalledWith(
      "POST",
      `/periods/${periodId}/publish`,
      { version: 3 },
      expect.any(String)
    );
    expect(screen.getByRole("button", { name: "No unpublished changes" })).toBeDisabled();
  });

  it("applies the selected template with both versions", async () => {
    const client = setup(mockClient());
    fireEvent.click(await screen.findByRole("button", { name: "Apply template" }));
    await waitFor(() =>
      expect(client.periodCommand).toHaveBeenCalledWith(
        "POST",
        `/periods/${periodId}/apply-template`,
        { version: 3, templateId, templateVersion: 2 },
        expect.any(String)
      )
    );
  });

  it("is read-only without manage or publish permissions and for archived rosters", async () => {
    setup(
      mockClient({
        period: vi.fn(async () => rosterView({ access: { canManage: false, canPublish: false } })),
      })
    );
    expect(
      await screen.findByText("You can view this roster but not change it.")
    ).toBeInTheDocument();
    for (const name of ["Add shift", "Publish version", "Archive roster", "Edit shift"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  it("clears the roster when access is revoked during a command", async () => {
    setup(mockClient({ periodCommand: vi.fn(async () => Promise.reject({ status: 403 })) }));
    fireEvent.click(await screen.findByRole("button", { name: "Archive roster" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("do not have access");
    expect(screen.queryByText("Anna")).not.toBeInTheDocument();
  });

  it("shows a not-found state for another workspace's roster", async () => {
    setup(mockClient({ period: vi.fn(async () => Promise.reject({ status: 404 })) }));
    expect(await screen.findByRole("alert")).toHaveTextContent("does not exist in this workspace");
  });

  it.each([
    ["de", "Schicht hinzufügen", "Veröffentlichungsverlauf"],
    ["vi", "Thêm ca", "Lịch sử công bố"],
  ])("renders copy in %s", async (locale, add, history) => {
    setup(mockClient(), locale);
    expect(await screen.findByRole("button", { name: add })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: history })).toBeInTheDocument();
  });
});
