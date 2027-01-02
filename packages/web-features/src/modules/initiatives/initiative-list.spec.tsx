import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { InitiativeCreate } from "./initiative-create";
import { InitiativeList } from "./initiative-list";
import {
  initiativeId,
  initiativeList,
  initiativeView,
  mila,
  mockClient,
  olivia,
} from "./initiatives-fixtures";
import type { InitiativesClient } from "./initiatives-client";

function setup(client: InitiativesClient, { locale = "en", path = "/initiatives" } = {}) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/initiatives" element={<InitiativeList client={client} locale={locale} />} />
        <Route
          path="/initiatives/new"
          element={<InitiativeCreate client={client} locale={locale} />}
        />
        <Route path="/initiatives/:id" element={<p>Detail opened</p>} />
      </Routes>
    </MemoryRouter>
  );
}

describe("Initiative list", () => {
  it("lists initiatives with owner, status, target date and member count", async () => {
    setup(mockClient());
    expect(await screen.findByRole("link", { name: "Move the studio" })).toHaveAttribute(
      "href",
      `/initiatives/${initiativeId}`
    );
    const table = within(screen.getByRole("table"));
    expect(table.getByText("Olivia Owner")).toBeInTheDocument();
    expect(table.getByText("Active")).toBeInTheDocument();
    expect(table.getByText("Jun 30, 2027")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New initiative" })).toBeInTheDocument();
  });

  it("searches and filters on the server and returns to the first page", async () => {
    const list = vi.fn<InitiativesClient["list"]>(async () => initiativeList({ total: 60 }));
    setup(mockClient({ list }));
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(list.mock.lastCall?.[0].page).toBe(2));
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "studio" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "ON_HOLD" } });
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "all" } });
    await waitFor(() =>
      expect(list.mock.lastCall?.[0]).toEqual({
        q: "studio",
        status: "ON_HOLD",
        archived: "all",
        page: 1,
      })
    );
  });

  it("shows that the register is loading", async () => {
    setup(mockClient({ list: vi.fn(() => new Promise<never>(() => undefined)) }));
    expect(screen.getByText("Loading initiatives")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("explains an empty register to managers and to members", async () => {
    const nothing = (canManage: boolean) =>
      mockClient({
        list: vi.fn(async () => initiativeList({ items: [], total: 0, access: { canManage } })),
      });
    setup(nothing(true));
    expect(await screen.findByText("No initiatives yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New initiative" })).toBeInTheDocument();
    setup(nothing(false));
    expect(await screen.findByText(/when you own it or someone adds you/)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "New initiative" })).toHaveLength(1);
  });

  it("offers a reset when nothing matches the filters", async () => {
    const list = vi.fn<InitiativesClient["list"]>(async (filter) =>
      filter.q ? initiativeList({ items: [], total: 0 }) : initiativeList()
    );
    setup(mockClient({ list }));
    await screen.findByRole("table");
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "missing" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.click(await screen.findByRole("button", { name: "Clear search and filters" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(screen.getByLabelText("Search")).toHaveValue("");
  });

  it("retries after an error and hides the register when access is denied", async () => {
    const list = vi
      .fn<InitiativesClient["list"]>()
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValueOnce(initiativeList())
      .mockRejectedValueOnce({ status: 403 });
    setup(mockClient({ list }), { locale: "de" });
    expect(await screen.findByRole("alert")).toHaveTextContent("konnten nicht geladen werden");
    fireEvent.click(screen.getByRole("button", { name: "Erneut versuchen" }));
    await screen.findByRole("table");
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "ACTIVE" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("keinen Zugriff");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});

describe("Initiative create", () => {
  const path = "/initiatives/new";
  const fill = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const submit = () => fireEvent.click(screen.getByRole("button", { name: "Create initiative" }));

  it("validates locally, keeps input after a failure and reuses the retry key", async () => {
    const command = vi
      .fn<InitiativesClient["command"]>()
      .mockRejectedValueOnce({ status: 503 })
      .mockResolvedValueOnce(initiativeView());
    setup(mockClient({ command }), { path });
    await screen.findByLabelText("Name");
    submit();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a name and choose an owner");
    fill("Name", "Move the studio");
    fill("Owner", olivia.staffId);
    fill("Start date (optional)", "2027-07-01");
    fill("Target date (optional)", "2027-06-30");
    submit();
    expect(screen.getByRole("alert")).toHaveTextContent("on or before the target date");
    expect(command).not.toHaveBeenCalled();
    fill("Start date (optional)", "");
    expect(screen.queryByLabelText("Olivia Owner")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Mila Member"));
    submit();
    expect(await screen.findByRole("alert")).toHaveTextContent("Your input is kept");
    submit();
    expect(await screen.findByText("Detail opened")).toBeInTheDocument();
    const [first, second] = command.mock.calls;
    expect(first[2]).toEqual({
      name: "Move the studio",
      description: null,
      ownerStaffId: olivia.staffId,
      memberStaffIds: [mila.staffId],
      startDate: null,
      targetDate: "2027-06-30",
      status: "PLANNED",
    });
    expect(second[3]).toBe(first[3]);
  });

  it("shows the denied and failed staff list states instead of a form", async () => {
    const staffOptions = vi
      .fn<InitiativesClient["staffOptions"]>()
      .mockRejectedValueOnce({ status: 500 })
      .mockRejectedValueOnce({ status: 403 });
    setup(mockClient({ staffOptions }), { path });
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the staff list");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("do not have access"));
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });
});
