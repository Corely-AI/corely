import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import {
  assignmentId,
  equipmentId,
  equipmentView,
  followUpItem,
  followUpList,
  mockClient,
  userId,
} from "./assets-fixtures";
import type { AssetsClient } from "./assets-client";
import { EquipmentDetail } from "./equipment-detail";
import { FollowUps } from "./follow-ups";

const apiError = (status: number, code?: string) =>
  Object.assign(new Error("request failed"), { status, body: { code } });
const open = (client: AssetsClient, locale = "en") =>
  render(
    <MemoryRouter>
      <FollowUps client={client} locale={locale} />
    </MemoryRouter>
  );
const warranty = () =>
  followUpItem({
    kind: "WARRANTY",
    dueDate: "2026-12-31",
    overdue: false,
    custodian: null,
    source: {
      recordType: "equipment",
      recordId: equipmentId,
      field: "warrantyEndDate",
      recordedAt: "2026-12-01T09:00:00.000Z",
    },
  });

describe("Due returns and warranties", () => {
  it("shows each date with its origin and whether it has passed", async () => {
    open(
      mockClient({
        followUps: vi.fn(async () => followUpList({ items: [followUpItem(), warranty()] })),
      })
    );
    const [, ret, covered] = await screen.findAllByRole("row");
    expect(within(ret).getByText("Overdue")).toBeInTheDocument();
    expect(within(ret).getByText(/Expected return in the handover/)).toBeInTheDocument();
    expect(within(ret).getByText("Lena")).toBeInTheDocument();
    expect(within(covered).getByText(/Warranty end in the equipment record/)).toBeInTheDocument();
    expect(within(covered).queryByText("Ended")).not.toBeInTheDocument();
  });

  it("creates one task and keeps the key when the same request is retried", async () => {
    const reminderCommand = vi
      .fn<AssetsClient["reminderCommand"]>()
      .mockRejectedValueOnce(apiError(503))
      .mockResolvedValueOnce({
        reminder: { version: 1, status: "TASK_CREATED", remindOn: "2026-12-10", taskId: userId },
      });
    const followUps = vi
      .fn<AssetsClient["followUps"]>()
      .mockResolvedValueOnce(followUpList())
      .mockResolvedValue(
        followUpList({
          items: [
            followUpItem({
              canRemind: false,
              reminder: {
                version: 1,
                status: "TASK_CREATED",
                remindOn: "2026-12-10",
                taskId: userId,
              },
            }),
          ],
        })
      );
    open(mockClient({ followUps, reminderCommand }));
    fireEvent.click(await screen.findByRole("button", { name: "Create follow-up task" }));
    const form = within(screen.getByRole("form", { name: "Create follow-up task" }));
    await form.findByRole("option", { name: "Lena" });
    fireEvent.change(form.getByLabelText("Task for"), { target: { value: "staff-lena" } });
    fireEvent.click(form.getByRole("button", { name: "Create" }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    fireEvent.click(form.getByRole("button", { name: "Create" }));
    const link = await screen.findByRole("link", { name: "Open task" });
    expect(link).toHaveAttribute("href", `/tasks?task=${userId}`);
    const [first, second] = reminderCommand.mock.calls;
    expect(first).toEqual(second);
    expect(first.slice(0, 3)).toEqual([
      equipmentId,
      "",
      {
        kind: "RETURN",
        sourceId: assignmentId,
        dueDate: "2026-12-10",
        remindOn: "2026-12-10",
        ownerStaffId: "staff-lena",
        language: "en",
      },
    ]);
  });

  it("offers a reload when the date changed meanwhile", async () => {
    const followUps = vi.fn(async () => followUpList());
    open(
      mockClient({
        followUps,
        reminderCommand: vi.fn(async () => {
          throw apiError(409, "Assets:DUE_DATE_CHANGED");
        }),
      })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Create follow-up task" }));
    const form = within(screen.getByRole("form", { name: "Create follow-up task" }));
    await form.findByRole("option", { name: "Lena" });
    fireEvent.change(form.getByLabelText("Task for"), { target: { value: "staff-lena" } });
    fireEvent.click(form.getByRole("button", { name: "Create" }));
    const alert = within(await screen.findByRole("alert"));
    expect(alert.getByText(/This date changed/)).toBeInTheDocument();
    fireEvent.click(alert.getByRole("button"));
    await waitFor(() => expect(followUps).toHaveBeenCalledTimes(2));
  });

  it("offers cancelling only where the API allows it", async () => {
    const reminder = {
      version: 2,
      status: "SCHEDULED" as const,
      remindOn: "2026-12-18",
      taskId: null,
    };
    const reminderCommand = vi.fn<AssetsClient["reminderCommand"]>(async () => ({ reminder }));
    const items = [followUpItem({ reminder, canRemind: false, canCancel: false })];
    const { unmount } = open(mockClient({ followUps: vi.fn(async () => followUpList({ items })) }));
    expect(await screen.findByText(/Task will be created on/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel reminder" })).not.toBeInTheDocument();
    unmount();
    open(
      mockClient({
        followUps: vi.fn(async () => followUpList({ items: [{ ...items[0], canCancel: true }] })),
        reminderCommand,
      })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Cancel reminder" }));
    await waitFor(() =>
      expect(reminderCommand).toHaveBeenCalledWith(
        equipmentId,
        "/cancel",
        { kind: "RETURN", sourceId: assignmentId, dueDate: "2026-12-10", version: 2 },
        expect.any(String)
      )
    );
  });

  it("explains what is missing without Tasks or custody access and keeps the list", async () => {
    open(
      mockClient({
        followUps: vi.fn(async () =>
          followUpList({
            items: [{ ...warranty(), canRemind: false }],
            access: { canReadCustody: false, canUseTasks: false },
          })
        ),
      })
    );
    const note = within(await screen.findByRole("note"));
    expect(note.getByText(/You see warranties only/)).toBeInTheDocument();
    expect(note.getByText(/need the Tasks app/)).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Return" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create follow-up task" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export CSV" })).toBeEnabled();
  });

  it("separates denied, failed and empty states", async () => {
    const denied = open(
      mockClient({
        followUps: vi.fn(async () => {
          throw apiError(403);
        }),
      })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("do not have access");
    denied.unmount();
    const followUps = vi
      .fn<AssetsClient["followUps"]>()
      .mockRejectedValueOnce(apiError(500))
      .mockResolvedValueOnce(followUpList({ items: [], total: 0 }));
    open(mockClient({ followUps }));
    fireEvent.click(within(await screen.findByRole("alert")).getByRole("button"));
    expect(await screen.findByText("Nothing is due in this period")).toBeInTheDocument();
  });

  it.each([
    ["de", "Fällige Rückgaben und Garantien"],
    ["vi", "Thiết bị đến hạn trả và bảo hành"],
  ])("is translated (%s)", async (locale, title) => {
    open(mockClient(), locale);
    expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
  });

  describe("export", () => {
    const createObjectURL = vi.fn(() => "blob:export");
    const revokeObjectURL = vi.fn();
    beforeEach(() => {
      vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it("downloads with the chosen filter and releases the file", async () => {
      const followUpsCsv = vi.fn<AssetsClient["followUpsCsv"]>(async () => new Blob(["x"]));
      open(mockClient({ followUpsCsv }));
      await screen.findAllByRole("row");
      fireEvent.change(screen.getByLabelText("Type"), { target: { value: "RETURN" } });
      fireEvent.click(await screen.findByRole("button", { name: "Export CSV" }));
      await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:export"));
      expect(followUpsCsv).toHaveBeenCalledWith({ kind: "RETURN", withinDays: 30, page: 1 });
    });
  });
});

describe("Help on the equipment page", () => {
  const detail = (overrides: Partial<AssetsClient>, view = {}) =>
    render(
      <MemoryRouter>
        <EquipmentDetail
          client={mockClient({
            detail: vi.fn(async () =>
              equipmentView({
                held: true,
                access: { canManage: true, canReadCustody: true, canManageCustody: true },
                ...view,
              })
            ),
            ...overrides,
          })}
          equipmentId={equipmentId}
          currentUserId={userId}
        />
      </MemoryRouter>
    );

  it("prepares the return checklist only on request and records nothing", async () => {
    const custodyCommand = vi.fn<AssetsClient["custodyCommand"]>();
    const returnChecklist = vi.fn(mockClient().returnChecklist);
    detail({ returnChecklist, custodyCommand });
    const section = within(await screen.findByRole("region", { name: "Return checklist" }));
    expect(returnChecklist).not.toHaveBeenCalled();
    fireEvent.click(section.getByRole("button", { name: "Prepare checklist" }));
    expect(await section.findAllByRole("listitem")).toHaveLength(3);
    expect(section.getByText("LT-0042 · SN-55A")).toBeInTheDocument();
    expect(custodyCommand).not.toHaveBeenCalled();
  });

  it("hides the checklist without custody access", async () => {
    detail({}, { access: { canManage: true, canReadCustody: false, canManageCustody: false } });
    await screen.findByRole("region", { name: "Purchase" });
    expect(screen.queryByRole("region", { name: "Return checklist" })).not.toBeInTheDocument();
  });

  it("links a bill and shows a bill the reader may not open without any detail", async () => {
    const setPurchaseReference = vi.fn<AssetsClient["setPurchaseReference"]>(async () => ({
      status: "available",
      version: 1,
      vendorBillId: "bill-1",
      billNumber: "RE-77",
      billDate: "2026-11-02",
    }));
    const { unmount } = detail({ setPurchaseReference });
    const section = within(await screen.findByRole("region", { name: "Purchase" }));
    fireEvent.click(await section.findByRole("button", { name: "Link a bill" }));
    fireEvent.change(section.getByLabelText("Bill ID"), { target: { value: " bill-1 " } });
    fireEvent.click(section.getByRole("button", { name: "Save" }));
    expect(await section.findByRole("link", { name: "Bill RE-77" })).toHaveAttribute(
      "href",
      "/purchasing/vendor-bills/bill-1"
    );
    expect(setPurchaseReference).toHaveBeenCalledWith(
      equipmentId,
      { version: 0, vendorBillId: "bill-1" },
      expect.any(String)
    );
    unmount();
    detail({
      purchaseReference: vi.fn(async () => ({ status: "unavailable" as const, version: 1 })),
    });
    expect(await screen.findByText(/A bill is linked, but you cannot open it/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Bill/ })).not.toBeInTheDocument();
  });
});
