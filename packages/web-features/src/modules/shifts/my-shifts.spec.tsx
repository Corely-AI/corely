import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MyShifts } from "./my-shifts";
import { mockPublicationClient, myShiftsView } from "./shifts-publication-fixtures";
import type { ShiftsPublicationClient } from "./shifts-publication-client";

const originalWidth = window.innerWidth;
function setup(client: ShiftsPublicationClient, locale = "en") {
  render(<MyShifts client={client} locale={locale} today="2026-12-07" />);
  return client;
}

afterEach(() => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
});

describe("My shifts", () => {
  it("shows own published shifts by day with change markers, removals and freshness", async () => {
    const client = setup(mockPublicationClient());
    expect(await screen.findByRole("heading", { level: 1, name: "My shifts" })).toBeInTheDocument();
    expect(client.myShifts).toHaveBeenCalledWith(
      { from: "2026-12-07", to: "2026-12-20" },
      expect.any(AbortSignal)
    );
    const front = (await screen.findByText("Front desk")).closest("li")!;
    expect(within(front).getByText("09:00–13:00")).toBeInTheDocument();
    expect(within(front).getByText("Changed")).toBeInTheDocument();
    expect(within(front).getByText("Bring the keys")).toBeInTheDocument();
    const night = screen.getByText("Night cover").closest("li")!;
    expect(within(night).getByText("New")).toBeInTheDocument();
    expect(within(night).getByText("(ends next day)")).toBeInTheDocument();
    const removed = screen.getByRole("region", { name: "Removed since the previous version" });
    expect(within(removed).getByText(/Late desk/)).toBeInTheDocument();
    expect(screen.getByText(/Version 2 · published/)).toBeInTheDocument();
    expect(screen.getByText(/^Checked/)).toBeInTheDocument();
  });

  it("pages through ranges and keeps the layout single-column at phone width", async () => {
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    window.dispatchEvent(new Event("resize"));
    const client = setup(mockPublicationClient());
    await screen.findByText("Front desk");
    expect(document.querySelector("table")).toBeNull();
    const cards = screen
      .getAllByRole("listitem")
      .filter((item) => item.className.includes("border"));
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) {
      expect(card.className).not.toMatch(/(^|\s)(w-\[|min-w-\[)/);
    }
    fireEvent.click(screen.getByRole("button", { name: /Later/ }));
    expect(screen.queryByText("Front desk")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(client.myShifts).toHaveBeenLastCalledWith(
        { from: "2026-12-21", to: "2027-01-03" },
        expect.any(AbortSignal)
      )
    );
    fireEvent.click(screen.getByRole("button", { name: /Earlier/ }));
    fireEvent.click(screen.getByRole("button", { name: /Earlier/ }));
    await waitFor(() =>
      expect(client.myShifts).toHaveBeenLastCalledWith(
        { from: "2026-11-23", to: "2026-12-06" },
        expect.any(AbortSignal)
      )
    );
  });

  it("explains unlinked accounts, empty ranges, denial and failures", async () => {
    const myShifts = vi
      .fn<ShiftsPublicationClient["myShifts"]>()
      .mockResolvedValueOnce(myShiftsView({ linked: false, periods: [] }));
    setup(mockPublicationClient({ myShifts }));
    expect(await screen.findByText(/not linked to a staff profile/)).toBeInTheDocument();
  });

  it("shows an empty range in German and retries failures", async () => {
    const myShifts = vi
      .fn<ShiftsPublicationClient["myShifts"]>()
      .mockRejectedValueOnce({ status: 503 })
      .mockResolvedValueOnce(myShiftsView({ periods: [] }));
    setup(mockPublicationClient({ myShifts }), "de");
    expect(await screen.findByRole("alert")).toHaveTextContent("konnten nicht geladen werden");
    fireEvent.click(screen.getByRole("button", { name: "Erneut versuchen" }));
    expect(
      await screen.findByText("Keine veröffentlichten Schichten in diesem Zeitraum.")
    ).toBeInTheDocument();
  });

  it("clears the schedule when access is denied", async () => {
    setup(mockPublicationClient({ myShifts: vi.fn().mockRejectedValue({ status: 403 }) }));
    expect(await screen.findByRole("alert")).toHaveTextContent("do not have access");
    expect(screen.queryByText("Front desk")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });

  it("saves the notification choice", async () => {
    const client = setup(mockPublicationClient());
    const toggle = await screen.findByRole("checkbox", {
      name: "Notify me when my published shifts change",
    });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(await screen.findByRole("status")).toHaveTextContent("Notification choice saved.");
    expect(client.updateMyPreferences).toHaveBeenCalledWith(
      { version: 1, publicationNotifications: false },
      expect.any(String)
    );
    expect(toggle).not.toBeChecked();
  });
});
