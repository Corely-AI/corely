import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { EquipmentDetail } from "./equipment-detail";
import { equipmentId, equipmentView, mockClient, userId } from "./assets-fixtures";
import type { AssetsClient } from "./assets-client";

function setup(client: AssetsClient, locale = "en") {
  render(
    <MemoryRouter>
      <EquipmentDetail
        client={client}
        equipmentId={equipmentId}
        locale={locale}
        currentUserId={userId}
      />
    </MemoryRouter>
  );
}
const pdfFile = (name = "card.pdf", type = "application/pdf", size = 12) =>
  new File([new Uint8Array(size)], name, { type });

describe("Equipment detail", () => {
  it("shows identity, warranty, documents and history without naming other users", async () => {
    setup(mockClient());
    expect(await screen.findByRole("heading", { name: "Laptop 14" })).toBeInTheDocument();
    expect(screen.getByText("LT-0042 · Version 2")).toBeInTheDocument();
    const details = within(screen.getByRole("region", { name: "Details" }));
    expect(details.getByText("SN-55A")).toBeInTheDocument();
    expect(details.getByText("Berlin office")).toBeInTheDocument();
    expect(details.getByText(/from .*2026.* until .*2028/)).toBeInTheDocument();
    expect(screen.getByText("warranty.pdf")).toBeInTheDocument();
    const history = within(screen.getByRole("region", { name: "History" }));
    expect(await history.findByText(/Condition: New → Good/)).toBeInTheDocument();
    expect(history.getByText(/Location: empty → Berlin office/)).toBeInTheDocument();
    expect(history.getByText(/another user/)).toBeInTheDocument();
    expect(history.getByText(/· you/)).toBeInTheDocument();
    expect(history.queryByText(/someone-else/)).not.toBeInTheDocument();
  });

  it("saves an edit at the loaded version and reloads history", async () => {
    const command = vi.fn<AssetsClient["command"]>(async () =>
      equipmentView({ version: 3, condition: "DAMAGED" })
    );
    const history = vi.fn<AssetsClient["history"]>(async () => ({ items: [] }));
    setup(mockClient({ command, history }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Condition"), { target: { value: "DAMAGED" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Saved.");
    expect(command).toHaveBeenCalledWith(
      "PATCH",
      `/${equipmentId}`,
      expect.objectContaining({ version: 2, condition: "DAMAGED", assetTag: "LT-0042" }),
      expect.any(String)
    );
    expect(screen.getByText("LT-0042 · Version 3")).toBeInTheDocument();
    await waitFor(() => expect(history).toHaveBeenCalledTimes(2));
  });

  it("reapplies local edits and retains concurrent changes to untouched fields", async () => {
    const command = vi
      .fn<AssetsClient["command"]>()
      .mockRejectedValueOnce({ status: 409, body: { code: "Assets:STALE_VERSION" } })
      .mockResolvedValueOnce(equipmentView({ version: 6 }));
    const detail = vi
      .fn<AssetsClient["detail"]>()
      .mockResolvedValueOnce(equipmentView())
      .mockResolvedValueOnce(equipmentView({ version: 5, location: "Hamburg office" }));
    setup(mockClient({ command, detail }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Laptop 14 (spare)" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Someone changed this equipment");
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(screen.getByText("LT-0042 · Version 5")).toBeInTheDocument());
    expect(screen.getByLabelText("Name")).toHaveValue("Laptop 14 (spare)");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("status");
    expect(command.mock.calls[1][2]).toMatchObject({
      version: 5,
      name: "Laptop 14 (spare)",
      location: "Hamburg office",
    });
    expect(command.mock.calls[1][3]).not.toBe(command.mock.calls[0][3]);
  });

  it("keeps the edit baseline after a document command returns a newer record", async () => {
    const latest = equipmentView({ version: 5, name: "Renamed elsewhere" });
    const command = vi
      .fn<AssetsClient["command"]>()
      .mockResolvedValueOnce(latest)
      .mockRejectedValueOnce({ status: 409, code: "Assets:STALE_VERSION" })
      .mockResolvedValueOnce(equipmentView({ version: 6, name: latest.name }));
    const detail = vi
      .fn<AssetsClient["detail"]>()
      .mockResolvedValueOnce(equipmentView())
      .mockResolvedValueOnce(latest);
    setup(mockClient({ command, detail }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Location (optional)"), { target: { value: "Shelf" } });
    fireEvent.change(screen.getByLabelText("File"), { target: { files: [pdfFile()] } });
    fireEvent.click(screen.getByRole("button", { name: "Upload" }));
    await screen.findByText("LT-0042 · Version 5");

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Someone changed this equipment");
    expect(command.mock.calls[1][2]).toMatchObject({ version: 2, name: "Laptop 14" });
    fireEvent.change(screen.getByLabelText("Location (optional)"), {
      target: { value: "Shelf 2" },
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Someone changed this equipment");
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(screen.getByLabelText("Name")).toHaveValue(latest.name));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("status");
    expect(command.mock.calls[2][2]).toMatchObject({
      version: 5,
      name: latest.name,
      location: "Shelf 2",
    });
  });

  it.each([
    [403, "do not have access"],
    [404, "does not exist in this workspace"],
  ])("clears the details and draft when conflict reload returns %i", async (status, message) => {
    const command = vi
      .fn<AssetsClient["command"]>()
      .mockRejectedValueOnce({ status: 409, code: "Assets:STALE_VERSION" });
    const detail = vi
      .fn<AssetsClient["detail"]>()
      .mockResolvedValueOnce(equipmentView())
      .mockRejectedValueOnce({ status });
    setup(mockClient({ command, detail }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    fireEvent.click(await screen.findByRole("button", { name: "Reload" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(message));
    expect(screen.queryByRole("heading", { name: "Laptop 14" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "History" })).not.toBeInTheDocument();
    expect(screen.queryByText("warranty.pdf")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });

  it("archives after confirmation and offers only restore on an archived record", async () => {
    const command = vi
      .fn<AssetsClient["command"]>()
      .mockResolvedValueOnce(equipmentView({ version: 3, archivedAt: "2026-12-12T09:00:00.000Z" }))
      .mockResolvedValueOnce(equipmentView({ version: 4 }));
    setup(mockClient({ command }));
    fireEvent.click(await screen.findByRole("button", { name: "Archive" }));
    expect(command).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Confirm" })
    );
    expect(await screen.findByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(command).toHaveBeenCalledWith(
      "POST",
      `/${equipmentId}/archive`,
      { version: 2 },
      expect.any(String)
    );
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Add document" })).not.toBeInTheDocument();
    expect(screen.getByText("Archived")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(await screen.findByRole("button", { name: "Edit" })).toBeInTheDocument();
  });

  it("uploads, downloads and removes documents and rejects unsupported files", async () => {
    const command = vi.fn<AssetsClient["command"]>(async () => equipmentView({ version: 3 }));
    const downloadDocument = vi
      .fn<AssetsClient["downloadDocument"]>()
      .mockRejectedValueOnce({ status: 404 });
    setup(mockClient({ command, downloadDocument }));
    const file = await screen.findByLabelText("File");
    fireEvent.change(file, { target: { files: [pdfFile("notes.txt", "text/plain")] } });
    fireEvent.click(screen.getByRole("button", { name: "Upload" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("PDF, PNG or JPEG");
    fireEvent.change(file, {
      target: { files: [pdfFile("big.pdf", "application/pdf", 1024 * 1024 + 1)] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Upload" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("at most 1 MB");
    expect(command).not.toHaveBeenCalled();

    fireEvent.change(file, { target: { files: [pdfFile()] } });
    fireEvent.click(screen.getByRole("button", { name: "Upload" }));
    await waitFor(() =>
      expect(command).toHaveBeenCalledWith(
        "POST",
        `/${equipmentId}/documents`,
        expect.objectContaining({
          version: 2,
          filename: "card.pdf",
          contentType: "application/pdf",
          base64: "AAAAAAAAAAAAAAAA",
        }),
        expect.any(String)
      )
    );

    fireEvent.click(screen.getByRole("button", { name: "Download: warranty.pdf" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no longer available");

    fireEvent.click(screen.getByRole("button", { name: "Remove: warranty.pdf" }));
    expect(screen.getByText(/can no longer be downloaded/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(command).toHaveBeenLastCalledWith(
        "DELETE",
        `/${equipmentId}/documents/equipment-private-1`,
        { version: 3 },
        expect.any(String)
      )
    );
  });

  it("is read-only without manage access", async () => {
    setup(
      mockClient({
        detail: vi.fn(async () =>
          equipmentView({
            access: { canManage: false, canReadCustody: false, canManageCustody: false },
          })
        ),
      })
    );
    expect(await screen.findByRole("heading", { name: "Laptop 14" })).toBeInTheDocument();
    for (const name of ["Edit", "Archive", "Upload", "Remove: warranty.pdf"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: "Download: warranty.pdf" })).toBeInTheDocument();
  });

  it("shows not found, denied and retryable errors, and clears the record when access is lost", async () => {
    const detail = vi
      .fn<AssetsClient["detail"]>()
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValueOnce(equipmentView());
    const command = vi.fn<AssetsClient["command"]>().mockRejectedValueOnce({ status: 403 });
    setup(mockClient({ detail, command }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load equipment.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    fireEvent.click(await screen.findByRole("button", { name: "Archive" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("do not have access");
    expect(screen.queryByText("Laptop 14")).not.toBeInTheDocument();
    expect(screen.queryByText("warranty.pdf")).not.toBeInTheDocument();
  });

  it("explains a missing record in German", async () => {
    setup(mockClient({ detail: vi.fn(async () => Promise.reject({ status: 404 })) }), "de");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "existiert in diesem Arbeitsbereich"
    );
    expect(screen.queryByRole("button", { name: "Erneut versuchen" })).not.toBeInTheDocument();
  });
});
