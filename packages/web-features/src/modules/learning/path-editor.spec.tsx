import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { PathCreate, PathEdit } from "./path-editor-pages";
import {
  apiFailure,
  linkStepId,
  mockClient,
  ownerId,
  pathId,
  pathView,
  procedureId,
  procedureOptions,
  procedureStepId,
} from "./learning-fixtures";
import type { LearningClient } from "./learning-client";

function setup(client: LearningClient, route: "new" | "edit", currentUserId = ownerId) {
  render(
    <MemoryRouter
      initialEntries={[route === "new" ? "/learning/paths/new" : `/learning/paths/${pathId}/edit`]}
    >
      <Routes>
        <Route path="/learning/paths" element={<p>List opened</p>} />
        <Route path="/learning/paths/new" element={<PathCreate client={client} />} />
        <Route path="/learning/paths/:id" element={<p>Detail opened</p>} />
        <Route
          path="/learning/paths/:id/edit"
          element={<PathEdit client={client} pathId={pathId} currentUserId={currentUserId} />}
        />
      </Routes>
    </MemoryRouter>
  );
}

const stepNames = () =>
  within(screen.getByRole("group", { name: "Steps" }))
    .getAllByRole("button", { name: /^Remove: / })
    .map((button) => button.getAttribute("aria-label")?.replace("Remove: ", ""));

describe("Training path create", () => {
  it("builds a draft from a published procedure and an approved link", async () => {
    const pathCommand = vi.fn<LearningClient["pathCommand"]>(async () => pathView());
    setup(mockClient({ pathCommand }), "new");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: " Opening the shop " } });
    fireEvent.click(await screen.findByRole("button", { name: "Add: Open the till" }));
    expect(screen.getByRole("button", { name: "Added: Open the till" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Link title"), {
      target: { value: "Fire safety video" },
    });
    fireEvent.change(screen.getByLabelText("Web address"), {
      target: { value: "https://example.com/fire-safety" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add an approved link" }));
    expect(stepNames()).toEqual(["Open the till", "Fire safety video"]);
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    expect(await screen.findByText("Detail opened")).toBeInTheDocument();
    expect(pathCommand).toHaveBeenCalledWith(
      "POST",
      "",
      {
        name: "Opening the shop",
        description: null,
        steps: [
          { kind: "procedure", procedureId },
          { kind: "link", title: "Fire safety video", url: "https://example.com/fire-safety" },
        ],
      },
      expect.any(String)
    );
  });

  it("reorders and removes steps", async () => {
    const pathCommand = vi.fn<LearningClient["pathCommand"]>(async () => pathView());
    setup(mockClient({ pathCommand }), "new");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Closing" } });
    fireEvent.click(await screen.findByRole("button", { name: "Add: Open the till" }));
    fireEvent.click(screen.getByRole("button", { name: "Add: Count the float" }));
    expect(screen.getByRole("button", { name: "Move up: Open the till" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move down: Count the float" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Move up: Count the float" }));
    expect(stepNames()).toEqual(["Count the float", "Open the till"]);
    fireEvent.click(screen.getByRole("button", { name: "Remove: Count the float" }));
    expect(stepNames()).toEqual(["Open the till"]);
    expect(screen.getByRole("button", { name: "Add: Count the float" })).toBeEnabled();
  });

  it("refuses an incomplete link and a form without a name before calling the server", async () => {
    const pathCommand = vi.fn<LearningClient["pathCommand"]>(async () => pathView());
    setup(mockClient({ pathCommand }), "new");
    await screen.findByRole("button", { name: "Add: Open the till" });
    fireEvent.change(screen.getByLabelText("Link title"), { target: { value: "Intranet" } });
    for (const url of ["intranet/page", "ftp://example.com/file", "https://user:pw@example.com"]) {
      fireEvent.change(screen.getByLabelText("Web address"), { target: { value: url } });
      fireEvent.click(screen.getByRole("button", { name: "Add an approved link" }));
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Enter a title and a complete web address."
      );
    }
    fireEvent.change(screen.getByLabelText("Web address"), { target: { value: "" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Link title"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Enter a name.");
    expect(pathCommand).not.toHaveBeenCalled();
  });

  it("adds a typed link on Enter and never saves the path without it", async () => {
    const pathCommand = vi.fn<LearningClient["pathCommand"]>(async () => pathView());
    setup(mockClient({ pathCommand }), "new");
    await screen.findByRole("button", { name: "Add: Open the till" });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Opening" } });
    fireEvent.change(screen.getByLabelText("Link title"), { target: { value: "Fire safety" } });
    fireEvent.change(screen.getByLabelText("Web address"), {
      target: { value: "https://example.com/fire-safety" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Add the link or clear its fields before saving."
    );
    expect(pathCommand).not.toHaveBeenCalled();

    // False: the browser's own submit on Enter is prevented.
    expect(fireEvent.keyDown(screen.getByLabelText("Web address"), { key: "Enter" })).toBe(false);
    expect(stepNames()).toEqual(["Fire safety"]);
    // The added step has a "Link title" field too; the last one is for the next link.
    expect(screen.getAllByLabelText("Link title").at(-1)).toHaveValue("");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    expect(await screen.findByText("Detail opened")).toBeInTheDocument();
    expect(pathCommand.mock.calls[0][2]).toMatchObject({
      steps: [{ kind: "link", title: "Fire safety", url: "https://example.com/fire-safety" }],
    });
  });

  it("searches procedures on the server", async () => {
    const options = vi.fn<LearningClient["procedureOptions"]>(async (query) =>
      query
        ? procedureOptions({ items: [procedureOptions().items[1]], limited: true })
        : procedureOptions()
    );
    setup(mockClient({ procedureOptions: options }), "new");
    await screen.findByRole("button", { name: "Add: Open the till" });
    fireEvent.change(screen.getByLabelText("Find a procedure"), { target: { value: "float" } });
    fireEvent.click(screen.getByRole("button", { name: "Find" }));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Add: Open the till" })).not.toBeInTheDocument()
    );
    expect(options.mock.lastCall?.[0]).toBe("float");
    expect(screen.getByRole("button", { name: "Add: Count the float" })).toBeInTheDocument();
    expect(screen.getByText(/Narrow the search/)).toBeInTheDocument();
  });

  it("keeps links usable when the owner cannot read Knowledge", async () => {
    setup(
      mockClient({
        procedureOptions: vi.fn(async () =>
          procedureOptions({ knowledgeAvailable: false, items: [] })
        ),
      }),
      "new"
    );
    expect(await screen.findByRole("note")).toHaveTextContent("You need access to Knowledge");
    expect(screen.queryByLabelText("Find a procedure")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add an approved link" })).toBeEnabled();
  });

  it("reuses the idempotency key for an unchanged retry and explains server refusals", async () => {
    const pathCommand = vi
      .fn<LearningClient["pathCommand"]>()
      .mockRejectedValueOnce(apiFailure(500))
      .mockRejectedValueOnce(apiFailure(400, "Learning:PROCEDURE_NOT_PUBLISHED"))
      .mockResolvedValue(pathView());
    setup(mockClient({ pathCommand }), "new");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Closing" } });
    fireEvent.click(await screen.findByRole("button", { name: "Add: Open the till" }));
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong.");
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    expect(await screen.findByText(/A procedure in this path is not published/)).toBeVisible();
    expect(pathCommand.mock.calls[0][3]).toBe(pathCommand.mock.calls[1][3]);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Closing up" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    expect(await screen.findByText("Detail opened")).toBeInTheDocument();
    expect(pathCommand.mock.calls[2][3]).not.toBe(pathCommand.mock.calls[0][3]);
  });

  it("shows no form once the server denies access", async () => {
    setup(mockClient({ pathCommand: vi.fn(async () => Promise.reject(apiFailure(403))) }), "new");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Closing" } });
    fireEvent.click(screen.getByRole("button", { name: "Create draft" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You do not have access to training paths."
    );
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
  });

  it("goes back to the list on cancel", async () => {
    setup(mockClient(), "new");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("List opened")).toBeInTheDocument();
  });
});

describe("Training path edit", () => {
  it("saves the loaded steps with their ids at the loaded version", async () => {
    const pathCommand = vi.fn<LearningClient["pathCommand"]>(async () => pathView());
    setup(mockClient({ pathCommand }), "edit");
    expect(await screen.findByLabelText("Name")).toHaveValue("Opening the shop");
    expect(screen.queryByLabelText("Make me the owner of this path")).not.toBeInTheDocument();
    fireEvent.change(screen.getAllByLabelText("Link title")[0], {
      target: { value: "Fire safety film" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Move up: Fire safety film" }));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Detail opened")).toBeInTheDocument();
    expect(pathCommand).toHaveBeenCalledWith(
      "PATCH",
      `/${pathId}`,
      {
        version: 3,
        name: "Opening the shop",
        description: "What new staff need before their first shift.",
        ownerUserId: ownerId,
        steps: [
          {
            id: linkStepId,
            kind: "link",
            title: "Fire safety film",
            url: "https://example.com/fire-safety",
          },
          { id: procedureStepId, kind: "procedure", procedureId },
        ],
      },
      expect.any(String)
    );
  });

  it("lets another training owner take the path over", async () => {
    const pathCommand = vi.fn<LearningClient["pathCommand"]>(async () => pathView());
    setup(mockClient({ pathCommand }), "edit", "user-colleague");
    fireEvent.click(await screen.findByLabelText("Make me the owner of this path"));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Detail opened");
    expect(pathCommand.mock.lastCall?.[2]).toMatchObject({ ownerUserId: "user-colleague" });
  });

  it("keeps an unavailable procedure step without showing its title", async () => {
    const view = pathView({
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
    const pathCommand = vi.fn<LearningClient["pathCommand"]>(async () => view);
    setup(
      mockClient({
        path: vi.fn(async () => view),
        procedureOptions: vi.fn(async () => procedureOptions({ items: [] })),
        pathCommand,
      }),
      "edit"
    );
    expect(await screen.findByText("Unavailable step")).toBeInTheDocument();
    expect(screen.queryByText("Open the till")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Detail opened");
    expect(pathCommand.mock.lastCall?.[2]).toMatchObject({
      steps: [{ id: procedureStepId, kind: "procedure", procedureId }],
    });
  });

  it("reloads the path after a conflict", async () => {
    const path = vi
      .fn<LearningClient["path"]>()
      .mockResolvedValueOnce(pathView())
      .mockResolvedValue(pathView({ version: 4, name: "Opening the shop (new)" }));
    setup(
      mockClient({
        path,
        pathCommand: vi.fn(async () => Promise.reject(apiFailure(409, "Learning:STALE_VERSION"))),
      }),
      "edit"
    );
    fireEvent.click(await screen.findByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Someone else changed this path.");
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Name")).toHaveValue("Opening the shop (new)")
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not open the form for a reader, a missing path or an archived path", async () => {
    const cases: Array<[Partial<LearningClient>, string]> = [
      [
        { path: vi.fn(async () => pathView({ access: { canManage: false, canAssign: false } })) },
        "You do not have access to training paths.",
      ],
      [
        { path: vi.fn(async () => Promise.reject(apiFailure(404))) },
        "This training path does not exist or is not available to you.",
      ],
      [
        { path: vi.fn(async () => pathView({ status: "archived" })) },
        "This path is archived and can no longer be changed.",
      ],
    ];
    for (const [overrides, text] of cases) {
      const { unmount } = render(
        <MemoryRouter>
          <PathEdit client={mockClient(overrides)} pathId={pathId} />
        </MemoryRouter>
      );
      expect(await screen.findByRole("alert")).toHaveTextContent(text);
      expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
      unmount();
    }
  });
});
