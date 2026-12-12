import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { RosterBookingPanel } from "./roster-booking-panel";
import { periodId } from "./shifts-fixtures";
import { exceptionList, mockPublicationClient } from "./shifts-publication-fixtures";
import type { ShiftsPublicationClient } from "./shifts-publication-client";

function setup(
  client: ShiftsPublicationClient,
  props: { canPublish?: boolean; publishedVersion?: number | null; locale?: string } = {}
) {
  render(
    <RosterBookingPanel
      client={client}
      periodId={periodId}
      publishedVersion={props.publishedVersion ?? 2}
      canPublish={props.canPublish ?? true}
      timezone="Europe/Berlin"
      locale={props.locale ?? "en"}
    />
  );
  return client;
}

describe("Roster booking panel", () => {
  it("lists bookings outside published shifts without offering to cancel them", async () => {
    setup(mockPublicationClient());
    const list = await screen.findByRole("list", { name: "Bookings outside published shifts" });
    const [item] = within(list).getAllByRole("listitem");
    expect(item).toHaveTextContent("Anna");
    expect(item).toHaveTextContent("Booking");
    expect(item).toHaveTextContent(/3:30\s?PM|15:30/);
    expect(screen.getByText(/Nothing is cancelled or moved automatically/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /cancel/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Checked/)).toBeInTheDocument();
  });

  it("renders a separate row for each staff member on the same booking", async () => {
    const [booking] = exceptionList().items;
    const logError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      setup(
        mockPublicationClient({
          bookingExceptions: vi.fn(async () =>
            exceptionList({
              items: [booking, { ...booking, staffId: "staff-ben", staffDisplayName: "Ben" }],
            })
          ),
        })
      );
      const list = await screen.findByRole("list", { name: "Bookings outside published shifts" });
      expect(within(list).getAllByRole("listitem")).toHaveLength(2);
      expect(within(list).getByText("Anna")).toBeInTheDocument();
      expect(within(list).getByText("Ben")).toBeInTheDocument();
      expect(logError.mock.calls.map(([message]) => String(message))).not.toEqual(
        expect.arrayContaining([expect.stringMatching(/same key|unique.*key/i)])
      );
    } finally {
      logError.mockRestore();
    }
  });

  it("saves the booking policy with a stable key on retry and handles conflicts", async () => {
    const updateSettings = vi
      .fn<ShiftsPublicationClient["updateSettings"]>()
      .mockRejectedValueOnce({ status: 503 })
      .mockRejectedValueOnce({ status: 409 })
      .mockResolvedValueOnce({
        version: 3,
        bookingConstraint: "NONE",
        updatedAt: "2026-12-05T10:00:00.000Z",
        updatedByUserId: "manager",
      });
    const client = setup(mockPublicationClient({ updateSettings }));
    const select = await screen.findByLabelText(
      "Reservable times for staff-linked Booking resources"
    );
    expect(select).toHaveValue("PUBLISHED_SHIFTS");
    const save = screen.getByRole("button", { name: "Save policy" });
    expect(save).toBeDisabled();
    fireEvent.change(select, { target: { value: "NONE" } });
    fireEvent.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be saved");
    fireEvent.click(save);
    expect(await screen.findByRole("alert")).toHaveTextContent("changed elsewhere");
    expect(updateSettings.mock.calls[0][1]).toBe(updateSettings.mock.calls[1][1]);
    fireEvent.click(save);
    expect(await screen.findByRole("status")).toHaveTextContent("Booking policy saved.");
    expect(updateSettings).toHaveBeenLastCalledWith(
      { version: 2, bookingConstraint: "NONE" },
      expect.any(String)
    );
    await waitFor(() => expect(client.bookingExceptions).toHaveBeenCalledTimes(2));
  });

  it("shows the policy read-only to roster readers and explains the unenforced policy", async () => {
    const client = setup(
      mockPublicationClient({
        bookingExceptions: vi.fn(async () => exceptionList({ bookingConstraint: "NONE" })),
      }),
      { canPublish: false }
    );
    expect(await screen.findByText(/Booking does not enforce rosters/)).toBeInTheDocument();
    expect(
      screen.getByText("Not limited by rosters (People availability only)")
    ).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(client.settings).not.toHaveBeenCalled();
  });

  it("covers unpublished, empty and failed states in Vietnamese", async () => {
    const bookingExceptions = vi
      .fn<ShiftsPublicationClient["bookingExceptions"]>()
      .mockRejectedValueOnce({ status: 503 })
      .mockResolvedValueOnce(exceptionList({ items: [] }));
    setup(mockPublicationClient({ bookingExceptions }), { locale: "vi", canPublish: false });
    expect(await screen.findByRole("alert")).toHaveTextContent("Không tải được");
    fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText(/Không có lịch hẹn hiện tại/)).toBeInTheDocument();
  });

  it("keeps the policy editable when booking exceptions fail", async () => {
    setup(mockPublicationClient({ bookingExceptions: vi.fn().mockRejectedValue({ status: 503 }) }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Booking exceptions could not be loaded."
    );
    const select = await screen.findByRole("combobox");
    expect(select).toHaveValue("PUBLISHED_SHIFTS");
    expect(select).toBeEnabled();
  });

  it("asks to publish before checking bookings", async () => {
    setup(
      mockPublicationClient({
        bookingExceptions: vi.fn(async () => exceptionList({ publishedVersion: null, items: [] })),
      }),
      { publishedVersion: null }
    );
    expect(await screen.findByText(/Publish this roster to check bookings/)).toBeInTheDocument();
  });
});
