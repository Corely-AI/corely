import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AssignmentDetail } from "./assignment-detail";
import {
  apiFailure,
  assignmentId,
  assignmentView,
  linkStepId,
  mockClient,
  rita,
} from "./learning-fixtures";
import type { LearningClient } from "./learning-client";

function setup(client: LearningClient, options: { locale?: string; from?: string } = {}) {
  render(
    <MemoryRouter
      initialEntries={[
        { pathname: `/learning/assignments/${assignmentId}`, state: { from: options.from } },
      ]}
    >
      <Routes>
        <Route
          path="/learning/assignments/:id"
          element={
            <AssignmentDetail
              client={client}
              assignmentId={assignmentId}
              locale={options.locale ?? "en"}
            />
          }
        />
      </Routes>
    </MemoryRouter>
  );
}
const command = (result: ReturnType<typeof assignmentView>) =>
  vi.fn<LearningClient["assignmentCommand"]>(async () => result);

describe("Assigned training detail", () => {
  it("shows each step with who marked it as done, when and at which procedure version", async () => {
    setup(mockClient());
    expect(await screen.findByRole("heading", { name: "Opening the shop" })).toBeInTheDocument();
    expect(screen.getByText("1 of 2 steps")).toBeInTheDocument();
    expect(screen.getByText("Olivia Owner")).toBeInTheDocument();
    expect(screen.getByText("No confirmation needed")).toBeInTheDocument();
    const steps = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(steps[0]).toHaveTextContent(/Marked as done on .*2027.* by Lena Example/);
    expect(steps[0]).toHaveTextContent("Procedure version at that time: 3");
    expect(within(steps[0]).queryByRole("button")).not.toBeInTheDocument();
    expect(
      within(steps[1]).getByRole("button", { name: "Mark as done: Fire safety video" })
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to my training" })).toHaveAttribute(
      "href",
      "/learning/my"
    );
  });

  it("marks a step as done at the loaded version and shows the completed record", async () => {
    const done = assignmentView({
      version: 3,
      status: "completed",
      completedAt: "2027-01-06T08:00:00.000Z",
      progress: { done: 2, total: 2 },
      access: { canAttest: false, canConfirm: false, canWithdraw: false },
    });
    const assignmentCommand = command(done);
    setup(mockClient({ assignmentCommand }));
    fireEvent.click(await screen.findByRole("button", { name: /Mark as done/ }));
    expect(await screen.findByRole("status")).toHaveTextContent("Saved.");
    expect(assignmentCommand).toHaveBeenCalledWith(
      assignmentId,
      `steps/${linkStepId}/attest`,
      { version: 2, procedureVersion: null },
      expect.any(String)
    );
    expect(screen.getByText(/Completed on/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Mark as done/ })).not.toBeInTheDocument();
  });

  it("reuses the idempotency key when marking a step is retried", async () => {
    const assignmentCommand = vi
      .fn<LearningClient["assignmentCommand"]>()
      .mockRejectedValueOnce(apiFailure(500))
      .mockResolvedValue(assignmentView({ version: 3 }));
    setup(mockClient({ assignmentCommand }));
    fireEvent.click(await screen.findByRole("button", { name: /Mark as done/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong. Try again.");
    fireEvent.click(screen.getByRole("button", { name: /Mark as done/ }));
    await screen.findByRole("status");
    expect(assignmentCommand.mock.calls[0][3]).toBe(assignmentCommand.mock.calls[1][3]);
  });

  it("explains a procedure that cannot be attested and a record changed by someone else", async () => {
    const assignment = vi
      .fn<LearningClient["assignment"]>()
      .mockResolvedValueOnce(assignmentView())
      .mockResolvedValue(assignmentView({ version: 5 }));
    const assignmentCommand = vi
      .fn<LearningClient["assignmentCommand"]>()
      .mockRejectedValueOnce(apiFailure(409, "Learning:STEP_UNAVAILABLE"))
      .mockRejectedValueOnce(apiFailure(409, "Learning:STALE_VERSION"));
    setup(mockClient({ assignment, assignmentCommand }));
    fireEvent.click(await screen.findByRole("button", { name: /Mark as done/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You can mark this step as done only while the procedure is published and you can open it."
    );
    fireEvent.click(screen.getByRole("button", { name: /Mark as done/ }));
    expect(await screen.findByText(/This record was changed in the meantime/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await screen.findByRole("heading", { name: "Opening the shop" });
    expect(assignment).toHaveBeenCalledTimes(2);
  });

  it("sends the procedure version on screen and asks to reload once another is published", async () => {
    const [procedure, link] = assignmentView().steps;
    const assignment = vi.fn<LearningClient["assignment"]>(async () =>
      assignmentView({ steps: [{ ...procedure, done: null }, link] })
    );
    const assignmentCommand = vi
      .fn<LearningClient["assignmentCommand"]>()
      .mockRejectedValue(apiFailure(409, "Learning:PROCEDURE_VERSION_CHANGED"));
    setup(mockClient({ assignment, assignmentCommand }));
    fireEvent.click((await screen.findAllByRole("button", { name: /Mark as done/ }))[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The procedure was published again in the meantime. Reload and read it before you continue."
    );
    const shown = procedure.step.kind === "procedure" ? procedure.step.procedureVersion : undefined;
    expect(shown).toEqual(expect.any(Number));
    expect(assignmentCommand.mock.calls[0].slice(1, 3)).toEqual([
      `steps/${procedure.step.id}/attest`,
      { version: 2, procedureVersion: shown },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    await screen.findByRole("heading", { name: "Opening the shop" });
    expect(assignment).toHaveBeenCalledTimes(2);
  });

  it("tells a person who is their own reviewer that someone else has to confirm", async () => {
    setup(
      mockClient({
        assignment: vi.fn(async () =>
          assignmentView({
            status: "awaitingConfirmation",
            progress: { done: 2, total: 2 },
            reviewer: assignmentView().staff,
            access: { canAttest: false, canConfirm: false, canWithdraw: false },
          })
        ),
      })
    );
    expect(await screen.findByText(/Nobody confirms their own training/)).toBeVisible();
    expect(screen.queryByText(/The reviewer still has to confirm/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Confirm completion" })).not.toBeInTheDocument();
  });

  it("lets the reviewer confirm completion only after an explicit confirmation", async () => {
    const waiting = assignmentView({
      mine: false,
      status: "awaitingConfirmation",
      progress: { done: 2, total: 2 },
      reviewer: rita,
      access: { canAttest: false, canConfirm: true, canWithdraw: false },
    });
    const assignmentCommand = command(
      assignmentView({
        ...waiting,
        version: 3,
        status: "completed",
        completedAt: "2027-01-06T08:00:00.000Z",
        confirmation: {
          confirmedAt: "2027-01-06T08:00:00.000Z",
          confirmedBy: { userId: "user-rita", name: "Rita Reviewer" },
        },
        access: { canAttest: false, canConfirm: false, canWithdraw: false },
      })
    );
    setup(mockClient({ assignment: vi.fn(async () => waiting), assignmentCommand }), {
      from: "/learning/my",
    });
    expect(await screen.findByText(/The reviewer still has to confirm completion/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Mark as done/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirm completion" }));
    const dialog = within(screen.getByRole("alertdialog", { name: "Confirm completion" }));
    expect(dialog.getByText(/records under your name/)).toBeInTheDocument();
    expect(assignmentCommand).not.toHaveBeenCalled();
    fireEvent.click(dialog.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText(/Completion confirmed on .* by Rita Reviewer/)).toBeVisible();
    expect(assignmentCommand).toHaveBeenCalledWith(
      assignmentId,
      "confirm",
      { version: 2 },
      expect.any(String)
    );
    expect(screen.queryByRole("button", { name: "Confirm completion" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to my training" })).toBeInTheDocument();
  });

  it("lets a training owner withdraw, attest on behalf and see the follow-up task", async () => {
    const forOwner = assignmentView({
      mine: false,
      followUp: { status: "created", taskId: "task-1" },
      access: { canAttest: true, canConfirm: false, canWithdraw: true },
    });
    const assignmentCommand = command(
      assignmentView({
        ...forOwner,
        version: 3,
        status: "withdrawn",
        withdrawnAt: "2027-01-06T08:00:00.000Z",
        access: { canAttest: false, canConfirm: false, canWithdraw: false },
      })
    );
    setup(mockClient({ assignment: vi.fn(async () => forOwner), assignmentCommand }));
    expect(await screen.findByText(/You are recording steps for Lena Example/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Back to training records" })).toHaveAttribute(
      "href",
      "/learning/records"
    );
    expect(screen.getByText("A task was created in Tasks.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open task" })).toHaveAttribute(
      "href",
      "/tasks?task=task-1"
    );
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(assignmentCommand).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    expect(screen.getByText(/Steps already marked as done are kept/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText(/Withdrawn on/)).toBeInTheDocument();
    expect(assignmentCommand).toHaveBeenCalledWith(
      assignmentId,
      "withdraw",
      { version: 2 },
      expect.any(String)
    );
    expect(screen.queryByRole("button", { name: "Withdraw" })).not.toBeInTheDocument();
  });

  it("tells when the follow-up is scheduled or could not be created, without a task link", async () => {
    const blocked = assignmentView({ followUp: { status: "blocked", taskId: null } });
    setup(mockClient({ assignment: vi.fn(async () => blocked) }));
    expect(await screen.findByText(/No task could be created in Tasks/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open task" })).not.toBeInTheDocument();
  });

  it("clears the record when access is lost during a command", async () => {
    setup(
      mockClient({
        assignmentCommand: vi.fn(async () => Promise.reject(apiFailure(404))),
      })
    );
    fireEvent.click(await screen.findByRole("button", { name: /Mark as done/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This training record does not exist or is not available to you."
    );
    expect(screen.queryByText("Fire safety video")).not.toBeInTheDocument();
  });

  it("shows nothing of a record the reader may not open", async () => {
    setup(mockClient({ assignment: vi.fn(async () => Promise.reject(apiFailure(404))) }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This training record does not exist or is not available to you."
    );
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("renders in Vietnamese", async () => {
    setup(mockClient(), { locale: "vi" });
    expect(await screen.findByRole("button", { name: /Đánh dấu đã xong/ })).toBeInTheDocument();
    expect(screen.getByText("1 trên 2 bước")).toBeInTheDocument();
  });
});
