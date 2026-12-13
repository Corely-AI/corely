import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { EquipmentCreate } from "./equipment-create";
import { EquipmentList } from "./equipment-list";
import { equipmentId, equipmentList, equipmentView, mockClient } from "./assets-fixtures";
import type { AssetsClient } from "./assets-client";

function setup(client: AssetsClient, locale = "en", path = "/equipment") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/equipment" element={<EquipmentList client={client} locale={locale} />} />
        <Route
          path="/equipment/new"
          element={<EquipmentCreate client={client} locale={locale} />}
        />
        <Route path="/equipment/:id" element={<p>Detail opened</p>} />
      </Routes>
    </MemoryRouter>
  );
}

describe("Equipment list", () => {
  it("lists equipment with identifiers, condition, status and warranty", async () => {
    setup(mockClient());
    expect(await screen.findByRole("link", { name: "LT-0042" })).toHaveAttribute(
      "href",
      `/equipment/${equipmentId}`
    );
    const table = within(screen.getByRole("table"));
    expect(table.getByText("SN-55A")).toBeInTheDocument();
    expect(table.getByText("In service")).toBeInTheDocument();
    expect(table.getByText("In repair")).toBeInTheDocument();
    expect(table.getByText("Damaged")).toBeInTheDocument();
    expect(table.getByText(/until .*2028/)).toBeInTheDocument();
    expect(table.getByText("No warranty recorded")).toBeInTheDocument();
    expect(table.getByText("Not recorded")).toBeInTheDocument();
    expect(screen.getByText(/does not track stock quantities/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Register equipment" })).toHaveAttribute(
      "href",
      "/equipment/new"
    );
  });

  it("searches and filters on the server and resets to the first page", async () => {
    const list = vi.fn<AssetsClient["list"]>(async () => equipmentList({ total: 60 }));
    setup(mockClient({ list }));
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(list.mock.lastCall?.[0].page).toBe(2));
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "drill" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(list.mock.lastCall?.[0]).toMatchObject({ q: "drill", page: 1 }));
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "archived" } });
    fireEvent.change(screen.getByLabelText("Condition"), { target: { value: "DAMAGED" } });
    await waitFor(() =>
      expect(list.mock.lastCall?.[0]).toMatchObject({
        q: "drill",
        archived: "archived",
        condition: "DAMAGED",
        page: 1,
      })
    );
  });

  it("opens the record for an exact hand-typed identifier and reports a miss", async () => {
    const lookup = vi
      .fn<AssetsClient["lookup"]>()
      .mockResolvedValueOnce({ match: null, matchedOn: null })
      .mockResolvedValueOnce({ match: equipmentList().items[0], matchedOn: "assetTag" });
    setup(mockClient({ lookup }));
    await screen.findByRole("table");
    const field = screen.getByLabelText("Exact tag or serial number");
    fireEvent.change(field, { target: { value: "<>" } });
    fireEvent.click(screen.getByRole("button", { name: "Look up" }));
    expect(await screen.findByRole("status")).toHaveTextContent("No equipment has this tag");
    expect(lookup).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "XX-1" } });
    fireEvent.click(screen.getByRole("button", { name: "Look up" }));
    expect(await screen.findByRole("status")).toHaveTextContent("No equipment has this tag");
    fireEvent.change(field, { target: { value: " lt 0042 " } });
    fireEvent.click(screen.getByRole("button", { name: "Look up" }));
    expect(await screen.findByText("Detail opened")).toBeInTheDocument();
    expect(lookup).toHaveBeenLastCalledWith("lt 0042", expect.any(AbortSignal), undefined);
  });

  it("ignores an earlier successful lookup after the identifier changes", async () => {
    let finishEarlier!: (result: Awaited<ReturnType<AssetsClient["lookup"]>>) => void;
    const earlier = new Promise<Awaited<ReturnType<AssetsClient["lookup"]>>>((resolve) => {
      finishEarlier = resolve;
    });
    const lookup = vi
      .fn<AssetsClient["lookup"]>()
      .mockReturnValueOnce(earlier)
      .mockResolvedValueOnce({ match: null, matchedOn: null });
    setup(mockClient({ lookup }));
    await screen.findByRole("table");
    const field = screen.getByLabelText("Exact tag or serial number");
    fireEvent.change(field, { target: { value: "LT-0042" } });
    fireEvent.click(screen.getByRole("button", { name: "Look up" }));
    fireEvent.change(field, { target: { value: "MISSING" } });
    fireEvent.click(screen.getByRole("button", { name: "Look up" }));
    expect(await screen.findByRole("status")).toHaveTextContent("No equipment has this tag");
    expect(lookup.mock.calls[0][1]?.aborted).toBe(true);
    await act(async () =>
      finishEarlier({ match: equipmentList().items[0], matchedOn: "assetTag" })
    );
    expect(screen.queryByText("Detail opened")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("No equipment has this tag");
  });

  it("offers a filter reset for an empty search result", async () => {
    const list = vi.fn<AssetsClient["list"]>(async (filter) =>
      filter.q ? equipmentList({ items: [], total: 0 }) : equipmentList()
    );
    setup(mockClient({ list }));
    await screen.findByRole("table");
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "missing" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.click(await screen.findByRole("button", { name: "Clear search and filters" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.getByLabelText("Search")).toHaveValue("");
  });

  it("shows empty, error-with-retry, denied and read-only states", async () => {
    const list = vi
      .fn<AssetsClient["list"]>()
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValueOnce(
        equipmentList({
          items: [],
          total: 0,
          access: { canManage: false, canReadCustody: false, canManageCustody: false },
        })
      );
    setup(mockClient({ list }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load equipment.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No equipment found")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Register equipment" })).not.toBeInTheDocument();
  });

  it("clears the register when access is denied and localizes the page", async () => {
    setup(mockClient({ list: vi.fn(async () => Promise.reject({ status: 403 })) }), "de");
    expect(await screen.findByRole("alert")).toHaveTextContent("keinen Zugriff");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Ausstattung" })).toBeInTheDocument();
  });
});

describe("Equipment create", () => {
  const fill = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it("validates locally, explains a duplicate tag and reuses the retry key", async () => {
    const command = vi
      .fn<AssetsClient["command"]>()
      .mockRejectedValueOnce({ status: 503 })
      .mockRejectedValueOnce({ status: 409, body: { code: "Assets:DUPLICATE_ASSET_TAG" } })
      .mockResolvedValueOnce(equipmentView());
    setup(mockClient({ command }), "en", "/equipment/new");
    fireEvent.click(screen.getByRole("button", { name: "Register" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter an asset tag and a name");
    fill("Asset tag", "LT-0042");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fill("Name", "Laptop 14");
    fill("Warranty starts (optional)", "2027-02-01");
    fill("Warranty ends (optional)", "2027-01-01");
    fireEvent.click(screen.getByRole("button", { name: "Register" }));
    expect(screen.getByRole("alert")).toHaveTextContent("The warranty must start on or before");
    expect(command).not.toHaveBeenCalled();

    fill("Warranty ends (optional)", "2028-01-01");
    fireEvent.click(screen.getByRole("button", { name: "Register" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your input is kept");
    expect(screen.getByLabelText("Asset tag")).toHaveValue("LT-0042");
    fireEvent.click(screen.getByRole("button", { name: "Register" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already uses this asset tag");
    fireEvent.click(screen.getByRole("button", { name: "Register" }));
    expect(await screen.findByText("Detail opened")).toBeInTheDocument();

    const [first, second, third] = command.mock.calls;
    expect(first[2]).toMatchObject({
      assetTag: "LT-0042",
      name: "Laptop 14",
      serialNumber: null,
      condition: "GOOD",
      status: "IN_SERVICE",
      warrantyEndDate: "2028-01-01",
    });
    expect(second[3]).toBe(first[3]);
    expect(third[3]).toBe(first[3]);
  });

  it("keeps a duplicate error until the affected identifier is edited", async () => {
    const command = vi
      .fn<AssetsClient["command"]>()
      .mockRejectedValueOnce({ status: 409, code: "Assets:DUPLICATE_SERIAL_NUMBER" });
    setup(mockClient({ command }), "en", "/equipment/new");
    fill("Asset tag", "LT-1");
    fill("Name", "Laptop");
    fill("Serial number (optional)", "SN-1");
    fireEvent.click(screen.getByRole("button", { name: "Register" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already uses this serial number");
    fill("Asset tag", "LT-2");
    expect(screen.getByRole("alert")).toHaveTextContent("already uses this serial number");
    fill("Serial number (optional)", "SN-2");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("uses a new key when the input changes", async () => {
    const command = vi
      .fn<AssetsClient["command"]>()
      .mockRejectedValueOnce({ status: 503 })
      .mockResolvedValueOnce(equipmentView());
    setup(mockClient({ command }), "en", "/equipment/new");
    fill("Asset tag", "LT-1");
    fill("Name", "Laptop");
    fireEvent.click(screen.getByRole("button", { name: "Register" }));
    await screen.findByRole("alert");
    fill("Asset tag", "LT-2");
    fireEvent.click(screen.getByRole("button", { name: "Register" }));
    await screen.findByText("Detail opened");
    expect(command.mock.calls[1][3]).not.toBe(command.mock.calls[0][3]);
  });
});
