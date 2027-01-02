import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { AssignmentDetail } from "./assignment-detail";
import {
  apiFailure,
  assignmentId,
  assignmentView,
  mockClient,
  overview,
  pathId,
  pathOverview,
  procedureStepId,
} from "./learning-fixtures";
import type { LearningClient } from "./learning-client";
import { MyTraining } from "./my-training";
import { PathOverview } from "./path-overview";
import { TrainingOverview } from "./training-overview";

const Where = () => <p>at {useLocation().pathname}</p>;
function setup(client: LearningClient, entry = "/learning/overview", locale = "en") {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route
          path="/learning/overview"
          element={<TrainingOverview client={client} locale={locale} />}
        />
        <Route
          path="/learning/overview/:id"
          element={<PathOverview client={client} pathId={pathId} locale={locale} />}
        />
        <Route path="/learning/my" element={<MyTraining client={client} locale={locale} />} />
        <Route
          path="/learning/assignments/:id"
          element={<AssignmentDetail client={client} assignmentId={assignmentId} locale={locale} />}
        />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );
}
const pathEntry = `/learning/overview/${pathId}`;
/** Stubs the browser download and returns what was saved. */
function captureDownload() {
  const saved: { name: string }[] = [];
  vi.stubGlobal("URL", {
    ...URL,
    createObjectURL: vi.fn(() => "blob:test"),
    revokeObjectURL: vi.fn(),
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement
  ) {
    saved.push({ name: this.download });
  });
  return saved;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Training overview", () => {
  it("lists published paths with how many completed, are in progress and are overdue", async () => {
    setup(mockClient());
    const row = (await screen.findByRole("link", { name: "Opening the shop" })).closest("tr");
    expect(row).not.toBeNull();
    expect(
      within(row as HTMLElement)
        .getAllByRole("cell")
        .slice(1, 5)
        .map((cell) => cell.textContent)
    ).toEqual(["3", "1", "1", "1"]);
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Training path",
      "Assigned",
      "Completed",
      "In progress",
      "Overdue",
      "Actions",
    ]);
    expect(screen.getByText(/Staff who have left are not counted/)).toHaveTextContent(
      "As of Jan 6, 2027."
    );
    fireEvent.click(screen.getByRole("link", { name: "Opening the shop" }));
    expect(await screen.findByRole("heading", { name: "Opening the shop" })).toBeInTheDocument();
  });

  it("explains an empty overview to a training owner and to a manager", async () => {
    setup(mockClient({ overview: vi.fn(async () => overview({ items: [] })) }));
    expect(await screen.findByText("No published training path yet")).toBeInTheDocument();
    expect(
      screen.getByText("Publish a path and assign it to see who still has it open.")
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Export CSV" })).not.toBeInTheDocument();
  });

  it("tells a manager without assigned reports so, without owner hints", async () => {
    setup(
      mockClient({
        overview: vi.fn(async () => overview({ items: [], access: { canManage: false } })),
      })
    );
    expect(
      await screen.findByText("No training is assigned to people who report to you")
    ).toBeInTheDocument();
    expect(screen.queryByText(/Publish a path/)).not.toBeInTheDocument();
  });

  it("shows nothing when access is refused, and retries after a failed load", async () => {
    setup(mockClient({ overview: vi.fn(async () => Promise.reject(apiFailure(403))) }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You do not have access to the training overview."
    );
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("retries a failed load", async () => {
    const load = vi
      .fn<LearningClient["overview"]>()
      .mockRejectedValueOnce(apiFailure(500))
      .mockResolvedValue(overview());
    setup(mockClient({ overview: load }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the overview.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("link", { name: "Opening the shop" })).toBeInTheDocument();
  });

  it("exports every path in scope and reports a failed export", async () => {
    const saved = captureDownload();
    const overviewCsv = vi
      .fn<LearningClient["overviewCsv"]>()
      .mockResolvedValueOnce(new Blob(["csv"]))
      .mockRejectedValueOnce(apiFailure(500));
    setup(mockClient({ overviewCsv }));
    fireEvent.click(await screen.findByRole("button", { name: "Export CSV" }));
    await waitFor(() => expect(saved).toEqual([{ name: "training-overview-2027-01-06.csv" }]));
    expect(overviewCsv).toHaveBeenCalledWith(undefined);
    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The export could not be created. Try again."
    );
  });

  it("shows the overview in German", async () => {
    setup(mockClient(), "/learning/overview", "de");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Schulungsübersicht" })
    ).toBeInTheDocument();
    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
      "Lernpfad",
      "Zugewiesen",
      "Abgeschlossen",
      "In Arbeit",
      "Überfällig",
      "Aktionen",
    ]);
    expect(screen.getByText(/Stand: 06\.01\.2027\./)).toBeInTheDocument();
  });
});

describe("Overview of one training path", () => {
  it("groups people into overdue, in progress and completed", async () => {
    setup(mockClient(), pathEntry);
    expect(await screen.findByRole("heading", { name: "Opening the shop" })).toBeInTheDocument();
    expect(
      screen.getByText("Assigned: 3 · Completed: 1 · In progress: 1 · Overdue: 1")
    ).toBeInTheDocument();
    const names = (label: string) =>
      within(screen.getByRole("table", { name: label }))
        .getAllByRole("link")
        .map((link) => link.textContent);
    expect(names("Overdue")).toEqual(["Lena Example"]);
    expect(names("In progress")).toEqual(["Ben Example"]);
    expect(names("Completed")).toEqual(["Cara Example"]);
    // Overdue is stated in words, and so is an open request to mark a step again.
    expect(
      within(screen.getByRole("table", { name: "Overdue" })).getByText("Overdue")
    ).toBeVisible();
    expect(
      within(screen.getByRole("table", { name: "In progress" })).getByText("Asked again")
    ).toBeVisible();
    const completed = within(screen.getByRole("table", { name: "Completed" })).getAllByRole("cell");
    expect(completed.at(-1)).toHaveTextContent("1");
    expect(screen.getByText(/Records of staff who have left: 2\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to the overview" })).toHaveAttribute(
      "href",
      "/learning/overview"
    );
  });

  it("says so when a group is empty and hides the former-staff note when there is none", async () => {
    setup(
      mockClient({
        pathOverview: vi.fn(async () =>
          pathOverview({ overdue: [], changedSteps: [], formerStaffRecords: 0 })
        ),
      }),
      pathEntry
    );
    expect(await screen.findByRole("heading", { name: "Overdue (0)" })).toBeInTheDocument();
    expect(screen.getByText("Nobody")).toBeInTheDocument();
    expect(screen.queryByText(/staff who have left/)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Changed procedures" })).not.toBeInTheDocument();
  });

  it("asks for a changed step again only after the training owner confirms", async () => {
    const requestReattestation = vi.fn<LearningClient["requestReattestation"]>(async () => ({
      requested: 1,
      remaining: 0,
    }));
    const load = vi
      .fn<LearningClient["pathOverview"]>()
      .mockResolvedValueOnce(pathOverview())
      .mockResolvedValue(pathOverview({ changedSteps: [] }));
    setup(mockClient({ requestReattestation, pathOverview: load }), pathEntry);
    expect(await screen.findByRole("heading", { name: "Changed procedures" })).toBeInTheDocument();
    expect(
      screen.getByText("Marked as done on an older version: 1. Published now: version 4.")
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Ask to mark as done again: Open the till" })
    );
    const dialog = screen.getByRole("alertdialog");
    expect(dialog).toHaveTextContent("The earlier completion stays on record.");
    expect(requestReattestation).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(requestReattestation).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "Ask to mark as done again: Open the till" })
    );
    fireEvent.change(screen.getByLabelText("Due date (optional)"), {
      target: { value: "2027-02-01" },
    });
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Confirm" })
    );
    expect(await screen.findByRole("status")).toHaveTextContent("Asked again: 1.");
    expect(requestReattestation).toHaveBeenCalledWith(
      pathId,
      procedureStepId,
      { procedureVersion: 4, dueDate: "2027-02-01" },
      expect.any(String)
    );
    // The list is read again and the step is no longer listed as changed.
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Changed procedures" })).not.toBeInTheDocument()
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("reports what is left when one request could not take everyone", async () => {
    setup(
      mockClient({
        requestReattestation: vi.fn(async () => ({ requested: 200, remaining: 12 })),
      }),
      pathEntry
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Ask to mark as done again: Open the till" })
    );
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Confirm" })
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Asked again: 200. Still on an older version: 12. Ask again to continue."
    );
  });

  it("reuses the key when the same request is retried after a failure", async () => {
    const requestReattestation = vi
      .fn<LearningClient["requestReattestation"]>()
      .mockRejectedValueOnce(apiFailure(500))
      .mockResolvedValue({ requested: 1, remaining: 0 });
    setup(mockClient({ requestReattestation }), pathEntry);
    const askAndConfirm = async () => {
      fireEvent.click(
        await screen.findByRole("button", { name: "Ask to mark as done again: Open the till" })
      );
      fireEvent.click(
        within(screen.getByRole("alertdialog")).getByRole("button", { name: "Confirm" })
      );
    };
    await askAndConfirm();
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong");
    await askAndConfirm();
    await screen.findByRole("status");
    const keys = requestReattestation.mock.calls.map((call) => call[3]);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(1);
  });

  it("asks to reload when the procedure was published again in the meantime", async () => {
    const load = vi.fn<LearningClient["pathOverview"]>(async () => pathOverview());
    setup(
      mockClient({
        pathOverview: load,
        requestReattestation: vi.fn(async () =>
          Promise.reject(apiFailure(409, "Learning:PROCEDURE_VERSION_CHANGED"))
        ),
      }),
      pathEntry
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Ask to mark as done again: Open the till" })
    );
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Confirm" })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The procedure was published again in the meantime. Reload and read it before you continue."
    );
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("clears the page when access is lost while asking", async () => {
    setup(
      mockClient({
        requestReattestation: vi.fn(async () => Promise.reject(apiFailure(403))),
      }),
      pathEntry
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Ask to mark as done again: Open the till" })
    );
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Confirm" })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You do not have access to the training overview."
    );
    expect(screen.queryByText("Lena Example")).not.toBeInTheDocument();
  });

  it("shows a manager the changed procedures without a way to ask", async () => {
    setup(
      mockClient({
        pathOverview: vi.fn(async () => pathOverview({ access: { canManage: false } })),
      }),
      pathEntry
    );
    expect(await screen.findByRole("heading", { name: "Changed procedures" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Ask to mark as done again/ })
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/You decide whether to ask/)).not.toBeInTheDocument();
  });

  it("exports this path only", async () => {
    const saved = captureDownload();
    const overviewCsv = vi.fn<LearningClient["overviewCsv"]>(async () => new Blob(["csv"]));
    setup(mockClient({ overviewCsv }), pathEntry);
    fireEvent.click(await screen.findByRole("button", { name: "Export CSV" }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(overviewCsv).toHaveBeenCalledWith(pathId);
  });

  it.each([
    [404, "This training path does not exist, is not published or is not available to you."],
    [403, "You do not have access to the training overview."],
    [500, "Could not load the overview."],
  ])("explains a failed load (%i)", async (status, message) => {
    setup(
      mockClient({ pathOverview: vi.fn(async () => Promise.reject(apiFailure(status))) }),
      pathEntry
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(Boolean(screen.queryByRole("button", { name: "Retry" }))).toBe(status === 500);
  });

  it("leads back to the overview from a record opened there", async () => {
    setup(mockClient(), pathEntry);
    fireEvent.click(await screen.findByRole("link", { name: "Lena Example" }));
    expect(await screen.findByRole("link", { name: "Back to the overview" })).toHaveAttribute(
      "href",
      pathEntry
    );
  });
});

describe("Older versions and repeated steps on a record", () => {
  const entry = `/learning/assignments/${assignmentId}`;

  it("marks a completion made on an older procedure version", async () => {
    setup(mockClient(), entry);
    const [first, second] = within(await screen.findByRole("list")).getAllByRole("listitem");
    expect(first).toHaveTextContent("Older version");
    expect(first).toHaveTextContent("Version 4 is published now.");
    expect(second).not.toHaveTextContent("Older version");
  });

  it("shows who asked for a step again and keeps the earlier completion visible", async () => {
    const view = assignmentView({
      reattestationOpen: true,
      progress: { done: 0, total: 2 },
      reattestation: {
        requestedAt: "2027-02-01T09:00:00.000Z",
        requestedBy: { userId: "user-owner", name: "Olivia Owner" },
        completedBefore: "2027-01-05T10:00:00.000Z",
      },
    });
    view.steps[0] = {
      ...view.steps[0],
      done: null,
      earlier: [
        {
          attestedAt: "2027-01-05T09:30:00.000Z",
          attestedBy: { userId: "user-lena", name: "Lena Example" },
          procedureVersion: 3,
          replacedAt: "2027-02-01T09:00:00.000Z",
        },
      ],
    };
    setup(mockClient({ assignment: vi.fn(async () => view) }), entry);
    expect(
      await screen.findByText(
        /On .*2027.*, Olivia Owner asked for a changed step to be marked as done again\. Completed before that on/
      )
    ).toBeInTheDocument();
    expect(screen.getByText("Asked again")).toBeInTheDocument();
    const [first] = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(first).toHaveTextContent(/Earlier: marked as done on .* by Lena Example/);
    expect(first).toHaveTextContent("Procedure version at that time: 3");
    expect(
      within(first).getByRole("button", { name: "Mark as done: Open the till" })
    ).toBeEnabled();
  });

  it("flags training that was asked for again in the reader's own list", async () => {
    setup(
      mockClient({
        myTraining: vi.fn(async () => ({
          staffLinked: true,
          items: [assignmentView({ reattestationOpen: true })],
          toConfirm: [],
          asOf: "2027-01-06",
        })),
      }),
      "/learning/my"
    );
    expect(await screen.findByText("Asked again")).toBeInTheDocument();
  });
});
