import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PathDetail } from "./path-detail";
import {
  apiFailure,
  mockClient,
  pathId,
  pathView,
  procedureId,
  procedureStepId,
} from "./learning-fixtures";
import type { LearningClient } from "./learning-client";

function setup(client: LearningClient, locale = "en") {
  render(
    <MemoryRouter initialEntries={[`/learning/paths/${pathId}`]}>
      <Routes>
        <Route
          path="/learning/paths/:id"
          element={<PathDetail client={client} pathId={pathId} locale={locale} />}
        />
        <Route path="/learning/paths/:id/edit" element={<p>Edit opened</p>} />
      </Routes>
    </MemoryRouter>
  );
}

describe("Training path detail", () => {
  it("shows the ordered steps with their targets", async () => {
    setup(mockClient());
    expect(await screen.findByRole("heading", { name: "Opening the shop" })).toBeInTheDocument();
    expect(screen.getByText(/Owner: Olivia Owner · Version 3/)).toBeInTheDocument();
    const steps = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(steps).toHaveLength(2);
    expect(within(steps[0]).getByRole("link", { name: "Open the till" })).toHaveAttribute(
      "href",
      `/knowledge/published/${procedureId}`
    );
    expect(within(steps[0]).getByText(/Published version 4/)).toBeInTheDocument();
    const link = within(steps[1]).getByRole("link", { name: /Fire safety video/ });
    expect(link).toHaveAttribute("href", "https://example.com/fire-safety");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByRole("link", { name: "Edit" })).toHaveAttribute(
      "href",
      `/learning/paths/${pathId}/edit`
    );
  });

  it("shows no title or link for a procedure the reader cannot open", async () => {
    const view = pathView({
      status: "published",
      access: { canManage: false, canAssign: false },
      steps: [
        {
          id: procedureStepId,
          kind: "procedure",
          procedureId,
          available: false,
          title: null,
          procedureVersion: null,
        },
      ],
    });
    setup(mockClient({ path: vi.fn(async () => view) }));
    expect(await screen.findByText("Unavailable step")).toBeInTheDocument();
    expect(screen.queryByText("Open the till")).not.toBeInTheDocument();
    expect(within(screen.getByRole("list")).queryByRole("link")).not.toBeInTheDocument();
    for (const name of ["Edit", "Publish", "Archive"]) {
      expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name })).not.toBeInTheDocument();
    }
  });

  it("publishes a draft after confirmation at the loaded version", async () => {
    const pathCommand = vi.fn<LearningClient["pathCommand"]>(async () =>
      pathView({ status: "published", version: 4 })
    );
    setup(mockClient({ pathCommand }));
    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
    const dialog = within(screen.getByRole("alertdialog", { name: "Publish" }));
    expect(dialog.getByText(/Publishing approves this path/)).toBeInTheDocument();
    expect(pathCommand).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Saved.");
    expect(pathCommand).toHaveBeenCalledWith(
      "POST",
      `/${pathId}/publish`,
      { version: 3 },
      expect.any(String)
    );
    expect(screen.queryByRole("button", { name: "Publish" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("can cancel archiving, and hides every action once archived", async () => {
    const pathCommand = vi.fn<LearningClient["pathCommand"]>(async () =>
      pathView({ status: "archived", version: 4, archivedAt: "2026-12-12T09:00:00.000Z" })
    );
    setup(mockClient({ pathCommand }));
    fireEvent.click(await screen.findByRole("button", { name: "Archive" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(pathCommand).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(screen.getByText(/This cannot be undone/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("Archived")).toBeInTheDocument();
    expect(pathCommand.mock.lastCall?.[1]).toBe(`/${pathId}/archive`);
    expect(screen.queryByRole("button", { name: "Archive" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Edit" })).not.toBeInTheDocument();
  });

  it("reuses the idempotency key when the same command is retried", async () => {
    const pathCommand = vi
      .fn<LearningClient["pathCommand"]>()
      .mockRejectedValueOnce(apiFailure(500))
      .mockResolvedValue(pathView({ status: "published", version: 4 }));
    setup(mockClient({ pathCommand }));
    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await screen.findByRole("status");
    expect(pathCommand).toHaveBeenCalledTimes(2);
    expect(pathCommand.mock.calls[0][3]).toBe(pathCommand.mock.calls[1][3]);
  });

  it("offers a reload when someone else changed the path", async () => {
    const path = vi
      .fn<LearningClient["path"]>()
      .mockResolvedValueOnce(pathView())
      .mockResolvedValue(pathView({ version: 4, name: "Opening the shop (new)" }));
    setup(
      mockClient({
        path,
        pathCommand: vi.fn(async () => Promise.reject(apiFailure(409, "Learning:STALE_VERSION"))),
      })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Someone else changed this path.");
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(
      await screen.findByRole("heading", { name: "Opening the shop (new)" })
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("explains a rule the path does not meet yet", async () => {
    setup(
      mockClient({
        pathCommand: vi.fn(async () =>
          Promise.reject(apiFailure(400, "Learning:PROCEDURE_NOT_PUBLISHED"))
        ),
      })
    );
    fireEvent.click(await screen.findByRole("button", { name: "Publish" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "A procedure in this path is not published"
    );
    expect(screen.getByRole("heading", { name: "Opening the shop" })).toBeInTheDocument();
  });

  it("clears the path when access is lost during a command", async () => {
    setup(mockClient({ pathCommand: vi.fn(async () => Promise.reject(apiFailure(403))) }));
    fireEvent.click(await screen.findByRole("button", { name: "Archive" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You do not have access to training paths."
    );
    expect(screen.queryByText("Opening the shop")).not.toBeInTheDocument();
    expect(screen.queryByText("Open the till")).not.toBeInTheDocument();
  });

  it("separates not found, denied and failed loads", async () => {
    const cases: Array<[number, string, boolean]> = [
      [404, "This training path does not exist or is not available to you.", false],
      [403, "You do not have access to training paths.", false],
      [500, "Could not load training paths.", true],
    ];
    for (const [status, text, retry] of cases) {
      const { unmount } = render(
        <MemoryRouter>
          <PathDetail
            client={mockClient({ path: vi.fn(async () => Promise.reject(apiFailure(status))) })}
            pathId={pathId}
          />
        </MemoryRouter>
      );
      expect(await screen.findByRole("alert")).toHaveTextContent(text);
      expect(Boolean(screen.queryByRole("button", { name: "Retry" }))).toBe(retry);
      unmount();
    }
  });

  it("renders in German", async () => {
    setup(mockClient(), "de");
    expect(await screen.findByRole("button", { name: "Veröffentlichen" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Archivieren" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Entwurf")).toBeInTheDocument());
  });
});
