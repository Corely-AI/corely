import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PathList } from "./path-list";
import { apiFailure, mockClient, pathId, pathList } from "./learning-fixtures";
import type { LearningClient } from "./learning-client";

function setup(client: LearningClient, locale = "en") {
  render(
    <MemoryRouter initialEntries={["/learning/paths"]}>
      <Routes>
        <Route path="/learning/paths" element={<PathList client={client} locale={locale} />} />
        <Route path="/learning/paths/new" element={<p>Create opened</p>} />
        <Route path="/learning/paths/:id" element={<p>Detail opened</p>} />
      </Routes>
    </MemoryRouter>
  );
}

describe("Training path list", () => {
  it("lists paths with owner, status and step count", async () => {
    setup(mockClient());
    expect(await screen.findByRole("link", { name: "Opening the shop" })).toHaveAttribute(
      "href",
      `/learning/paths/${pathId}`
    );
    const table = within(screen.getByRole("table"));
    expect(table.getByText("Olivia Owner")).toBeInTheDocument();
    expect(table.getByText("Unknown owner")).toBeInTheDocument();
    expect(table.getByText("Draft")).toBeInTheDocument();
    expect(table.getByText("Published")).toBeInTheDocument();
    expect(table.getByText("What new staff need before their first shift.")).toBeInTheDocument();
    expect(screen.getByText(/holds no scores or grades/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "New training path" })).toHaveAttribute(
      "href",
      "/learning/paths/new"
    );
  });

  it("searches and filters on the server and resets to the first page", async () => {
    const listPaths = vi.fn<LearningClient["listPaths"]>(async () => pathList({ total: 60 }));
    setup(mockClient({ listPaths }));
    await screen.findByRole("table");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(listPaths.mock.lastCall?.[0].page).toBe(2));
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "shop" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(listPaths.mock.lastCall?.[0]).toMatchObject({ q: "shop", page: 1 }));
    fireEvent.change(await screen.findByLabelText("Show"), { target: { value: "archived" } });
    await waitFor(() =>
      expect(listPaths.mock.lastCall?.[0]).toMatchObject({
        q: "shop",
        status: "archived",
        page: 1,
      })
    );
  });

  it("gives a reader published paths only, with no status filter or create action", async () => {
    setup(
      mockClient({
        listPaths: vi.fn(async () =>
          pathList({
            items: [pathList().items[1]],
            total: 1,
            access: { canManage: false, canAssign: false },
          })
        ),
      })
    );
    expect(await screen.findByRole("link", { name: "Closing checklist" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Show")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "New training path" })).not.toBeInTheDocument();
  });

  it("explains an empty workspace to a training owner and to a reader", async () => {
    const empty = (canManage: boolean) =>
      mockClient({
        listPaths: vi.fn(async () => pathList({ items: [], total: 0, access: { canManage } })),
      });
    const { unmount } = render(
      <MemoryRouter>
        <PathList client={empty(true)} />
      </MemoryRouter>
    );
    expect(await screen.findByText("No training paths found")).toBeInTheDocument();
    expect(screen.getByText(/Create the first path/)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: "New training path" })).toHaveLength(1);
    unmount();
    setup(empty(false));
    expect(await screen.findByText("Published training paths will appear here.")).toBeVisible();
    expect(screen.queryByRole("link", { name: "New training path" })).not.toBeInTheDocument();
  });

  it("offers to clear a search that finds nothing", async () => {
    const listPaths = vi
      .fn<LearningClient["listPaths"]>()
      .mockResolvedValueOnce(pathList())
      .mockResolvedValueOnce(pathList({ items: [], total: 0 }))
      .mockResolvedValue(pathList());
    setup(mockClient({ listPaths }));
    await screen.findByRole("table");
    fireEvent.change(screen.getByLabelText("Search"), { target: { value: "nothing" } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText("Try another search or filter.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear search and filters" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
    expect(listPaths.mock.lastCall?.[0]).toMatchObject({ q: "", status: "current", page: 1 });
    expect(screen.getByLabelText("Search")).toHaveValue("");
  });

  it("shows nothing protected when access is denied", async () => {
    setup(mockClient({ listPaths: vi.fn(async () => Promise.reject(apiFailure(403))) }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You do not have access to training paths."
    );
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("search")).not.toBeInTheDocument();
  });

  it("offers a retry after a load failure", async () => {
    const listPaths = vi
      .fn<LearningClient["listPaths"]>()
      .mockRejectedValueOnce(apiFailure(500))
      .mockResolvedValue(pathList());
    setup(mockClient({ listPaths }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load training paths.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("table")).toBeInTheDocument();
  });

  it("renders in German", async () => {
    setup(mockClient(), "de");
    expect(await screen.findByRole("heading", { name: "Lernpfade" })).toBeInTheDocument();
    const table = within(await screen.findByRole("table"));
    expect(table.getByText("Entwurf")).toBeInTheDocument();
    expect(table.getByText("Veröffentlicht")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Neuer Lernpfad" })).toBeInTheDocument();
  });
});
