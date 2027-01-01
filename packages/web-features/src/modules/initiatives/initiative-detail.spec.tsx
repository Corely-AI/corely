import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { InitiativeDetail } from "./initiative-detail";
import {
  initiativeId,
  initiativeView,
  leaver,
  mockClient,
  olivia,
  userId,
} from "./initiatives-fixtures";
import type { InitiativesClient } from "./initiatives-client";

function setup(client: InitiativesClient, locale = "en") {
  render(
    <MemoryRouter>
      <InitiativeDetail
        client={client}
        initiativeId={initiativeId}
        locale={locale}
        currentUserId={userId}
      />
    </MemoryRouter>
  );
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("Initiative detail", () => {
  it("shows the record with its people, dates and history", async () => {
    setup(mockClient());
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Move the studio");
    const details = within(screen.getByRole("region", { name: "Details" }));
    expect(details.getByText("Olivia Owner")).toBeInTheDocument();
    expect(details.getByText("Mila Member")).toBeInTheDocument();
    expect(details.getByText("Jun 30, 2027")).toBeInTheDocument();
    expect(await screen.findByText("Status: Planned → Active")).toBeInTheDocument();
    expect(screen.getByText("Members added: Mila Member")).toBeInTheDocument();
    expect(screen.getByText(/another user/)).toBeInTheDocument();
  });

  it("is read-only for a member without the manage permission", async () => {
    setup(
      mockClient({
        detail: vi.fn(async () => initiativeView({ access: { canManage: false } })),
      })
    );
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("completes only after confirmation and then offers to reopen", async () => {
    const command = vi.fn<InitiativesClient["command"]>(async () =>
      initiativeView({
        status: "COMPLETED",
        version: 3,
        completedAt: "2027-01-05T09:00:00.000Z",
      })
    );
    setup(mockClient({ command }));
    await screen.findByRole("heading", { level: 1 });
    click("Complete");
    expect(command).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Confirm" })
    );
    expect(await screen.findByRole("button", { name: "Reopen" })).toBeInTheDocument();
    expect(command.mock.calls[0].slice(0, 3)).toEqual([
      "POST",
      `/${initiativeId}/complete`,
      { version: 2 },
    ]);
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("offers only a restore for an archived initiative", async () => {
    setup(
      mockClient({
        detail: vi.fn(async () => initiativeView({ archivedAt: "2027-01-05T09:00:00.000Z" })),
      })
    );
    expect(await screen.findByRole("button", { name: "Restore" })).toBeInTheDocument();
    for (const name of ["Edit", "Complete", "Archive"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
  });

  it("keeps only edited fields on a stale version and takes the other changes over", async () => {
    const command = vi
      .fn<InitiativesClient["command"]>()
      .mockRejectedValueOnce({ status: 409, code: "Initiatives:STALE_VERSION" })
      .mockResolvedValueOnce(initiativeView({ name: "My name", version: 6 }));
    const detail = vi
      .fn<InitiativesClient["detail"]>()
      .mockResolvedValueOnce(initiativeView())
      .mockResolvedValueOnce(initiativeView({ name: "Their name", status: "ON_HOLD", version: 5 }));
    setup(mockClient({ command, detail }));
    await screen.findByRole("heading", { level: 1 });
    click("Edit");
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "My name" } });
    click("Save changes");
    expect(await screen.findByRole("alert")).toHaveTextContent("Someone else changed");
    click("Load the current version");
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(screen.getByLabelText("Name")).toHaveValue("My name");
    click("Save changes");
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(command.mock.calls[1][2]).toMatchObject({
      version: 5,
      name: "My name",
      status: "ON_HOLD",
    });
  });

  it("keeps a former colleague selectable while editing", async () => {
    setup(
      mockClient({
        detail: vi.fn(async () =>
          initiativeView({ members: [leaver], memberStaffIds: [leaver.staffId] })
        ),
      })
    );
    await screen.findByRole("heading", { level: 1 });
    click("Edit");
    expect(await screen.findByLabelText("Lea Leaver (no longer active)")).toBeChecked();
    expect(screen.getByLabelText("Owner")).toHaveValue(olivia.staffId);
  });

  it("clears the record when access ends and distinguishes load failures", async () => {
    const command = vi.fn<InitiativesClient["command"]>().mockRejectedValue({ status: 404 });
    setup(mockClient({ command }));
    await screen.findByRole("heading", { level: 1 });
    click("Archive");
    click("Confirm");
    expect(await screen.findByRole("alert")).toHaveTextContent("not a member");
    expect(screen.queryByText("Lease ends in summer")).not.toBeInTheDocument();
  });

  it("offers a retry after a failed load and localizes the page", async () => {
    const detail = vi
      .fn<InitiativesClient["detail"]>()
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValueOnce(initiativeView());
    setup(mockClient({ detail }), "vi");
    fireEvent.click(await screen.findByRole("button", { name: "Thử lại" }));
    expect(await screen.findByText("Người phụ trách")).toBeInTheDocument();
    expect(screen.getByText("Đang thực hiện")).toBeInTheDocument();
  });
});
