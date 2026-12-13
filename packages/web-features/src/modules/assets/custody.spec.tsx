import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import {
  assignmentId,
  custodyList,
  custodyView,
  equipmentCustody,
  equipmentId,
  equipmentView,
  mockClient,
  userId,
} from "./assets-fixtures";
import type { AssetsClient } from "./assets-client";
import { CustodyOverview } from "./custody-overview";
import { EquipmentDetail } from "./equipment-detail";
import { MyEquipment } from "./my-equipment";

const apiError = (status: number, code?: string) =>
  Object.assign(new Error("request failed"), { status, body: { code } });
const custodyReader = (overrides = {}) =>
  equipmentView({
    access: { canManage: true, canReadCustody: true, canManageCustody: true },
    ...overrides,
  });

function detail(client: AssetsClient) {
  render(
    <MemoryRouter>
      <EquipmentDetail client={client} equipmentId={equipmentId} currentUserId={userId} />
    </MemoryRouter>
  );
}
const holder = () => screen.findByRole("region", { name: "Holder" });

describe("Equipment custody section", () => {
  it("tells a register reader only that the item is handed over", async () => {
    const custody = vi.fn<AssetsClient["custody"]>();
    detail(mockClient({ detail: vi.fn(async () => equipmentView({ held: true })), custody }));
    expect(await screen.findByText("Handed over to someone")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Holder" })).not.toBeInTheDocument();
    expect(custody).not.toHaveBeenCalled();
  });

  it("hands an item over and reuses the key when the same handover is retried", async () => {
    const custodyCommand = vi
      .fn<AssetsClient["custodyCommand"]>()
      .mockRejectedValueOnce(apiError(503))
      .mockResolvedValueOnce(equipmentCustody({ current: custodyView() }));
    const load = vi.fn(async () => custodyReader());
    detail(mockClient({ detail: load, custodyCommand }));
    const section = within(await holder());
    fireEvent.click(await section.findByRole("button", { name: "Hand over" }));
    const form = within(section.getByRole("form", { name: "Hand over equipment" }));
    expect(form.getByText(/approved request does not mean/)).toBeInTheDocument();
    await form.findByRole("option", { name: "Lena" });

    fireEvent.change(form.getByLabelText("Team member"), { target: { value: "staff-lena" } });
    fireEvent.change(form.getByLabelText("Date and time"), {
      target: { value: "2026-12-10T10:00" },
    });
    fireEvent.change(form.getByLabelText("Condition"), { target: { value: "FAIR" } });
    fireEvent.click(form.getByRole("button", { name: "Save" }));
    expect(await form.findByRole("alert")).toHaveTextContent("retrying the same action is safe");
    expect(form.getByLabelText("Team member")).toHaveValue("staff-lena");

    fireEvent.click(form.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(section.queryByRole("form")).not.toBeInTheDocument());
    expect(section.getByText("Lena")).toBeInTheDocument();
    const [first, second] = custodyCommand.mock.calls;
    expect(first.slice(0, 3)).toEqual([
      equipmentId,
      "",
      {
        staffId: "staff-lena",
        assignedAt: new Date("2026-12-10T10:00").toISOString(),
        condition: "FAIR",
        expectedReturnDate: null,
        requestId: null,
        note: null,
      },
    ]);
    expect(second[3]).toBe(first[3]);
    // The item is loaded again because its condition may have changed.
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it("shows a custody-specific message when the assignment history is full", async () => {
    detail(
      mockClient({
        detail: vi.fn(async () => custodyReader()),
        custodyCommand: vi.fn(async () => {
          throw apiError(400, "Assets:CUSTODY_LIMIT_EXCEEDED");
        }),
      })
    );
    const section = within(await holder());
    fireEvent.click(await section.findByRole("button", { name: "Hand over" }));
    const form = within(section.getByRole("form", { name: "Hand over equipment" }));
    await form.findByRole("option", { name: "Lena" });
    fireEvent.change(form.getByLabelText("Team member"), { target: { value: "staff-lena" } });
    fireEvent.click(form.getByRole("button", { name: "Save" }));

    expect(await form.findByRole("alert")).toHaveTextContent(
      "This equipment has reached the maximum number of custody periods."
    );
  });

  it("records a same-minute return at the loaded version without backdating it", async () => {
    const custodyCommand = vi.fn<AssetsClient["custodyCommand"]>(async () =>
      equipmentCustody({
        past: [
          custodyView({
            version: 4,
            status: "RETURNED",
            returnedAt: "2026-12-11T09:00:00.000Z",
            conditionAtReturn: "DAMAGED",
          }),
        ],
      })
    );
    detail(
      mockClient({
        detail: vi.fn(async () => custodyReader({ held: true })),
        custody: vi.fn(async () =>
          equipmentCustody({
            current: custodyView({ version: 3, assignedAt: "2026-12-10T10:00:23.100Z" }),
          })
        ),
        custodyCommand,
      })
    );
    const section = within(await holder());
    const button = await section.findByRole("button", { name: "Record return" });
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-10T10:00:23.800Z"));
      fireEvent.click(button);
    } finally {
      vi.useRealTimers();
    }
    const form = within(section.getByRole("form", { name: "Record return" }));
    expect(form.queryByLabelText("Team member")).not.toBeInTheDocument();
    fireEvent.change(form.getByLabelText("Condition"), { target: { value: "DAMAGED" } });
    fireEvent.click(form.getByRole("button", { name: "Save" }));
    expect(await section.findByText("Condition at return")).toBeInTheDocument();
    expect(section.getByText("Nobody holds this item")).toBeInTheDocument();
    expect(custodyCommand).toHaveBeenCalledWith(
      equipmentId,
      `/${assignmentId}/return`,
      expect.objectContaining({
        version: 3,
        returnedAt: "2026-12-10T10:00:24.000Z",
        condition: "DAMAGED",
        note: null,
      }),
      expect.any(String)
    );
  });

  it("closes an outdated form and reloads when someone else changed the holder", async () => {
    const custody = vi
      .fn<AssetsClient["custody"]>()
      .mockResolvedValueOnce(equipmentCustody())
      .mockResolvedValue(equipmentCustody({ current: custodyView() }));
    detail(
      mockClient({
        detail: vi.fn(async () => custodyReader()),
        custody,
        custodyCommand: vi.fn(async () => {
          throw apiError(409, "Assets:ALREADY_IN_CUSTODY");
        }),
      })
    );
    const section = within(await holder());
    fireEvent.click(await section.findByRole("button", { name: "Hand over" }));
    await section.findByRole("option", { name: "Ben" });
    fireEvent.change(section.getByLabelText("Team member"), { target: { value: "staff-ben" } });
    fireEvent.click(section.getByRole("button", { name: "Save" }));
    expect(await section.findByRole("alert")).toHaveTextContent("holder of this equipment changed");
    fireEvent.click(section.getByRole("button", { name: "Reload" }));
    expect(await screen.findByText("Lena")).toBeInTheDocument();
    expect(within(await holder()).queryByRole("form")).not.toBeInTheDocument();
  });

  it("marks a holder who left and offers no changes to someone who may only read", async () => {
    detail(
      mockClient({
        detail: vi.fn(async () => custodyReader({ held: true })),
        custody: vi.fn(async () =>
          equipmentCustody({
            current: custodyView({
              custodian: { staffId: "staff-lena", displayName: "Lena", departed: true },
              requestId: "req-1",
            }),
            access: { canManage: false },
          })
        ),
      })
    );
    const section = within(await holder());
    expect(await section.findByText("Left the team")).toBeInTheDocument();
    expect(section.getByRole("link", { name: "Equipment request" })).toHaveAttribute(
      "href",
      "/requests/req-1"
    );
    expect(section.getByText(/not proof of handover/)).toBeInTheDocument();
    expect(section.queryByRole("button")).not.toBeInTheDocument();
  });

  it("explains why a held item cannot be archived", async () => {
    detail(
      mockClient({
        detail: vi.fn(async () => equipmentView({ held: true })),
        command: vi.fn(async () => {
          throw apiError(409, "Assets:EQUIPMENT_IN_CUSTODY");
        }),
      })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Archive" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText(/Record the return before archiving/)).toBeInTheDocument();
  });
});

describe("Custody overview", () => {
  const setup = (client: AssetsClient) =>
    render(
      <MemoryRouter>
        <CustodyOverview client={client} />
      </MemoryRouter>
    );

  it("points to items still held by people who left", async () => {
    const list = vi.fn<AssetsClient["custodyList"]>(async () =>
      custodyList({
        outstandingFromDeparted: 1,
        items: [
          custodyView({
            custodian: { staffId: "staff-mara", displayName: "Mara", departed: true },
          }),
        ],
      })
    );
    setup(mockClient({ custodyList: list }));
    expect(
      await screen.findByText("Items still held by people who left the team: 1")
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "LT-0042" })).toHaveAttribute(
      "href",
      `/equipment/${equipmentId}`
    );
    fireEvent.click(screen.getByRole("button", { name: "Show these items" }));
    await waitFor(() =>
      expect(list).toHaveBeenLastCalledWith(
        { state: "active", departedOnly: true, page: 1 },
        expect.anything()
      )
    );
  });

  it("separates a denied view from a failed one that can be retried", async () => {
    const { unmount } = setup(
      mockClient({
        custodyList: vi.fn(async () => {
          throw apiError(403);
        }),
      })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("do not have access");
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    unmount();

    setup(
      mockClient({
        custodyList: vi
          .fn<AssetsClient["custodyList"]>()
          .mockRejectedValueOnce(apiError(500))
          .mockResolvedValue(custodyList({ items: [], total: 0 })),
      })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No handovers found")).toBeInTheDocument();
  });
});

describe("My equipment", () => {
  const setup = (client: AssetsClient) => render(<MyEquipment client={client} />);

  it("confirms receipt and retries with the same key", async () => {
    const acknowledge = vi
      .fn<AssetsClient["acknowledge"]>()
      .mockRejectedValueOnce(apiError(503))
      .mockResolvedValueOnce({
        staffLinked: true,
        items: [
          custodyView({ mine: true, version: 2, acknowledgedAt: "2026-12-10T11:00:00.000Z" }),
        ],
      });
    setup(mockClient({ acknowledge }));
    const confirm = await screen.findByRole("button", { name: "I have received this item" });
    fireEvent.click(confirm);
    expect(await screen.findByRole("alert")).toHaveTextContent("retrying the same action is safe");
    fireEvent.click(confirm);
    expect(await screen.findByText(/Receipt confirmed on/)).toBeInTheDocument();
    expect(acknowledge.mock.calls[0]).toEqual([equipmentId, assignmentId, 1, expect.any(String)]);
    expect(acknowledge.mock.calls[1][3]).toBe(acknowledge.mock.calls[0][3]);
  });

  it("explains a missing staff link, an empty list and missing access", async () => {
    for (const [result, text] of [
      [async () => ({ staffLinked: false, items: [] }), /not linked to an active team member/],
      [async () => ({ staffLinked: true, items: [] }), /No equipment is handed over to you/],
      [
        async () => {
          throw apiError(403);
        },
        /do not have access to your equipment list/,
      ],
    ] as const) {
      const { unmount } = setup(mockClient({ myCustody: vi.fn(result) }));
      expect(await screen.findByText(text)).toBeInTheDocument();
      unmount();
    }
  });
});
