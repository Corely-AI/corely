import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { AssignTraining } from "./assign-training";
import {
  apiFailure,
  assignOptions,
  assignmentId,
  mockClient,
  pathId,
  pathView,
  recordList,
  rita,
} from "./learning-fixtures";
import type { LearningClient } from "./learning-client";
import { PathDetail } from "./path-detail";
import { TrainingRecords } from "./training-records";

const Where = () => <p>at {useLocation().pathname + useLocation().search}</p>;
function setup(client: LearningClient, entry = "/learning/records", locale = "en") {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route
          path="/learning/records"
          element={<TrainingRecords client={client} locale={locale} />}
        />
        <Route
          path="/learning/records/assign"
          element={<AssignTraining client={client} locale={locale} />}
        />
        <Route
          path="/learning/paths/:id"
          element={<PathDetail client={client} pathId={pathId} locale={locale} />}
        />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );
}

describe("Training records", () => {
  it("lists records with person, status, progress, due date and reviewer", async () => {
    setup(mockClient());
    const rows = within(await screen.findByRole("table")).getAllByRole("row");
    expect(within(rows[1]).getByRole("link", { name: "Lena Example" })).toHaveAttribute(
      "href",
      `/learning/assignments/${assignmentId}`
    );
    expect(rows[1]).toHaveTextContent("Overdue");
    expect(rows[1]).toHaveTextContent("1 of 2 steps");
    expect(rows[2]).toHaveTextContent("Ben Example (no longer on staff)");
    expect(rows[2]).toHaveTextContent("Waiting for confirmation");
    expect(rows[2]).toHaveTextContent("No due date");
    expect(rows[2]).toHaveTextContent("Rita Reviewer");
    expect(screen.getByText(/It is not a test result or a rating/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Assign training" })).toHaveAttribute(
      "href",
      "/learning/records/assign"
    );
  });

  it("filters by status and offers to clear an empty result", async () => {
    const assignments = vi
      .fn<LearningClient["assignments"]>()
      .mockResolvedValueOnce(recordList())
      .mockResolvedValueOnce(recordList({ items: [], total: 0 }))
      .mockResolvedValue(recordList());
    setup(mockClient({ assignments }));
    await screen.findByRole("table");
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "completed" } });
    expect(await screen.findByText("No training records found")).toBeInTheDocument();
    expect(assignments.mock.lastCall?.[0]).toEqual({ status: "completed", page: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Clear search and filters" }));
    await screen.findByRole("table");
    expect(assignments.mock.lastCall?.[0]).toEqual({ status: "open", page: 1 });
  });

  it("gives a manager the list without the assign action", async () => {
    setup(
      mockClient({
        assignments: vi.fn(async () =>
          recordList({ items: [recordList().items[0]], total: 1, access: { canManage: false } })
        ),
      })
    );
    await screen.findByRole("table");
    expect(screen.queryByRole("link", { name: "Assign training" })).not.toBeInTheDocument();
  });

  it("shows nothing when access is denied", async () => {
    setup(mockClient({ assignments: vi.fn(async () => Promise.reject(apiFailure(403))) }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You do not have access to training records."
    );
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});

describe("Assign training", () => {
  it("assigns the chosen path to the chosen staff with a due date", async () => {
    const assign = vi.fn<LearningClient["assign"]>(async () => ({
      items: [],
      created: 1,
      existing: 1,
    }));
    setup(mockClient({ assign }), "/learning/records/assign", "de");
    fireEvent.change(await screen.findByLabelText("Lernpfad"), { target: { value: pathId } });
    expect(screen.getByText(/Keine Bestätigung nötig/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Lena Example"));
    fireEvent.click(screen.getByLabelText("Ben Example"));
    fireEvent.change(screen.getByLabelText("Fällig am (optional)"), {
      target: { value: "2027-02-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Zuweisen" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Neu zugewiesen: 1. Bereits zugewiesen, unverändert: 1."
    );
    expect(assign).toHaveBeenCalledWith(
      {
        pathId,
        staffIds: ["staff-ben", "staff-lena"],
        dueDate: "2027-02-01",
        // The follow-up task is titled in the language of the person assigning.
        language: "de",
      },
      expect.any(String)
    );
    expect(screen.getByLabelText("Lena Example")).not.toBeChecked();
  });

  it("preselects the path from the link and names its reviewer", async () => {
    const second = assignOptions().paths[1];
    setup(mockClient(), `/learning/records/assign?pathId=${second.id}`);
    expect(await screen.findByLabelText("Training path")).toHaveValue(second.id);
    expect(screen.getByText(`Completion is confirmed by: ${rita.displayName}`)).toBeVisible();
  });

  it("asks for a path and a person before sending anything", async () => {
    const assign = vi.fn<LearningClient["assign"]>();
    setup(mockClient({ assign }), "/learning/records/assign");
    fireEvent.click(await screen.findByRole("button", { name: "Assign" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a path and at least one person.");
    expect(assign).not.toHaveBeenCalled();
    // The message goes away as soon as the selection changes.
    fireEvent.click(screen.getByLabelText("Lena Example"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reuses the idempotency key for the same selection and explains refusals", async () => {
    const assign = vi
      .fn<LearningClient["assign"]>()
      .mockRejectedValueOnce(apiFailure(500))
      .mockRejectedValueOnce(apiFailure(400, "Learning:STAFF_NOT_AVAILABLE"))
      .mockResolvedValue({ items: [], created: 1, existing: 0 });
    setup(mockClient({ assign }), `/learning/records/assign?pathId=${pathId}`);
    fireEvent.click(await screen.findByLabelText("Lena Example"));
    const submit = screen.getByRole("button", { name: "Assign" });
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
    fireEvent.click(submit);
    expect(await screen.findByText(/no longer on staff\. Reload the page/)).toBeInTheDocument();
    fireEvent.click(submit);
    await screen.findByRole("status");
    const keys = assign.mock.calls.map((call) => call[1]);
    expect(new Set(keys).size).toBe(1);
  });

  it("names the limit when more people are chosen than one request takes", async () => {
    const assign = vi.fn<LearningClient["assign"]>();
    const staff = Array.from({ length: 51 }, (_, index) => ({
      staffId: `staff-${index}`,
      displayName: `Person ${index}`,
      archived: false,
    }));
    setup(
      mockClient({ assign, assignOptions: vi.fn(async () => assignOptions({ staff })) }),
      `/learning/records/assign?pathId=${pathId}`
    );
    for (const box of await screen.findAllByRole("checkbox")) {
      fireEvent.click(box);
    }
    expect(screen.getByText("Selected: 51 of at most 50")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Assign" }));
    expect(screen.getByRole("alert")).toHaveTextContent("at most 50 people at a time");
    expect(assign).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("Person 50"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Selected: 50 of at most 50")).toBeInTheDocument();
  });

  it("explains when there is nothing to assign or nobody to assign to", async () => {
    setup(
      mockClient({ assignOptions: vi.fn(async () => assignOptions({ paths: [], staff: [] })) }),
      "/learning/records/assign"
    );
    expect(await screen.findByText(/There is no published path yet/)).toBeInTheDocument();
    expect(screen.getByText(/There are no staff profiles yet/)).toBeInTheDocument();
  });

  it("shows no form when the reader may not assign", async () => {
    setup(
      mockClient({ assignOptions: vi.fn(async () => Promise.reject(apiFailure(403))) }),
      "/learning/records/assign"
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You do not have access to training records."
    );
    expect(screen.queryByRole("button", { name: "Assign" })).not.toBeInTheDocument();
  });
});

describe("Reviewer on a training path", () => {
  const published = (overrides = {}) =>
    pathView({ status: "published", publishedAt: "2026-12-11T09:00:00.000Z", ...overrides });

  it("lets a training owner name a reviewer and links to assigning the path", async () => {
    const pathCommand = vi.fn<LearningClient["pathCommand"]>(async () =>
      published({ version: 4, reviewer: rita, reviewerStaffId: rita.staffId })
    );
    setup(
      mockClient({ path: vi.fn(async () => published()), pathCommand }),
      `/learning/paths/${pathId}`
    );
    expect(await screen.findByRole("link", { name: "Assign training" })).toHaveAttribute(
      "href",
      `/learning/records/assign?pathId=${pathId}`
    );
    const select = screen.getByLabelText("Completion is confirmed by");
    expect(select).toHaveValue("");
    await within(select).findByRole("option", { name: "Rita Reviewer" });
    expect(screen.getByRole("button", { name: "Save reviewer" })).toBeDisabled();
    fireEvent.change(select, { target: { value: rita.staffId } });
    fireEvent.click(screen.getByRole("button", { name: "Save reviewer" }));
    await waitFor(() =>
      expect(pathCommand).toHaveBeenCalledWith(
        "POST",
        `/${pathId}/reviewer`,
        { version: 3, reviewerStaffId: rita.staffId },
        expect.any(String)
      )
    );
    expect(await screen.findByRole("status")).toHaveTextContent("Saved.");
    expect(screen.getByLabelText("Completion is confirmed by")).toHaveValue(rita.staffId);
  });

  it("shows a reader the reviewer without any control, and no section when there is none", async () => {
    const reader = { canManage: false, canAssign: false };
    const staffOptions = vi.fn<LearningClient["staffOptions"]>();
    setup(
      mockClient({
        path: vi.fn(async () => published({ reviewer: rita, access: reader })),
        staffOptions,
      }),
      `/learning/paths/${pathId}`
    );
    expect(await screen.findByText("Completion is confirmed by: Rita Reviewer")).toBeVisible();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Assign training" })).not.toBeInTheDocument();
    expect(staffOptions).not.toHaveBeenCalled();
  });

  it("explains a reviewer who is no longer on staff", async () => {
    setup(
      mockClient({
        path: vi.fn(async () => published()),
        pathCommand: vi.fn(async () =>
          Promise.reject(apiFailure(400, "Learning:REVIEWER_NOT_AVAILABLE"))
        ),
      }),
      `/learning/paths/${pathId}`
    );
    const select = await screen.findByLabelText("Completion is confirmed by");
    await within(select).findByRole("option", { name: "Lena Example" });
    fireEvent.change(select, { target: { value: "staff-lena" } });
    fireEvent.click(screen.getByRole("button", { name: "Save reviewer" }));
    expect(
      await screen.findByText("This person is no longer on staff. Choose someone else.")
    ).toBeInTheDocument();
  });
});
