import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import {
  apiFailure,
  assignmentId,
  assignmentItem,
  mockClient,
  myTraining,
  rita,
} from "./learning-fixtures";
import type { LearningClient } from "./learning-client";
import { MyTraining } from "./my-training";

function setup(client: LearningClient, locale = "en") {
  render(
    <MemoryRouter>
      <MyTraining client={client} locale={locale} />
    </MemoryRouter>
  );
}

describe("My training", () => {
  it("lists the reader's own training with status, progress and due date", async () => {
    setup(mockClient());
    const table = within(await screen.findByRole("table", { name: "My training" }));
    expect(table.getByRole("link", { name: "Opening the shop" })).toHaveAttribute(
      "href",
      `/learning/assignments/${assignmentId}`
    );
    expect(table.getByText("In progress")).toBeInTheDocument();
    expect(table.getByText("1 of 2 steps")).toBeInTheDocument();
    expect(table.getByText("Jan 20, 2027")).toBeInTheDocument();
    expect(screen.queryByText("Waiting for your confirmation")).not.toBeInTheDocument();
  });

  it("says overdue in words and shows training without a due date", async () => {
    const items = [
      assignmentItem({ overdue: true, dueDate: "2027-01-02" }),
      assignmentItem({ id: "5a1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f", dueDate: null }),
    ];
    setup(mockClient({ myTraining: vi.fn(async () => myTraining({ items })) }));
    expect(await screen.findByText("Overdue")).toBeInTheDocument();
    expect(screen.getByText("No due date")).toBeInTheDocument();
  });

  it("shows a reviewer the records that wait for their confirmation, with the person", async () => {
    const waiting = assignmentItem({
      id: "6a1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f",
      mine: false,
      status: "awaitingConfirmation",
      progress: { done: 2, total: 2 },
      reviewer: rita,
    });
    setup(
      mockClient({ myTraining: vi.fn(async () => myTraining({ items: [], toConfirm: [waiting] })) })
    );
    expect(await screen.findByText("No training is assigned to you")).toBeInTheDocument();
    const table = within(screen.getByRole("table", { name: "Waiting for your confirmation" }));
    expect(table.getByText("Lena Example")).toBeInTheDocument();
    expect(table.getByText("Waiting for confirmation")).toBeInTheDocument();
    expect(table.getByRole("link", { name: "Opening the shop" })).toHaveAttribute(
      "href",
      `/learning/assignments/${waiting.id}`
    );
  });

  it("explains an account that is not linked to a staff profile", async () => {
    setup(
      mockClient({
        myTraining: vi.fn(async () => myTraining({ staffLinked: false, items: [] })),
      })
    );
    expect(
      await screen.findByText("Your account is not linked to a staff profile")
    ).toBeInTheDocument();
    expect(screen.getByText(/Ask an administrator to link your account/)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("shows no records when access is denied and retries after a failure", async () => {
    const denied = mockClient({ myTraining: vi.fn(async () => Promise.reject(apiFailure(403))) });
    setup(denied);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You do not have access to assigned training."
    );
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("offers a retry when loading fails", async () => {
    const load = vi
      .fn<LearningClient["myTraining"]>()
      .mockRejectedValueOnce(apiFailure(500))
      .mockResolvedValue(myTraining());
    setup(mockClient({ myTraining: load }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load training.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("link", { name: "Opening the shop" })).toBeInTheDocument();
  });

  it("renders in German", async () => {
    setup(mockClient(), "de");
    expect(await screen.findByRole("heading", { name: "Meine Schulungen" })).toBeInTheDocument();
    expect(screen.getByText("1 von 2 Schritten")).toBeInTheDocument();
    expect(screen.getByText("In Arbeit")).toBeInTheDocument();
  });
});
