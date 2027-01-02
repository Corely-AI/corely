import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { TaskContext } from "@corely/contracts";
import { TaskContextPanel } from "./task-context-panel";
import type { TaskContextClient } from "./tasks-client";

const initiative = "6f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
const milestone = "11111111-2a4d-4b8e-9c1f-0a2b3c4d5e6f";

async function open(sources: TaskContext["sources"]) {
  const addSource = vi.fn();
  const client = {
    get: vi.fn(async () => ({ comments: [], files: [], sources })),
    addSource,
  } as unknown as TaskContextClient;
  const { container } = render(
    <TaskContextPanel client={client} taskId="task-1" workspaceId="w 1" locale="en" canWrite />
  );
  const details = container.querySelector("details");
  if (!details) {
    throw new Error("Task context is missing");
  }
  details.open = true;
  fireEvent(details, new Event("toggle"));
  await screen.findByRole("heading", { name: "Linked records" });
  return addSource;
}

it("links a task back to its milestone and keeps the other record links", async () => {
  await open([
    { kind: "milestone", id: `${initiative}_${milestone}`, status: "available" },
    { kind: "equipment", id: "item-1", status: "available" },
    { kind: "milestone", status: "unavailable" },
  ]);
  expect(screen.getByRole("link", { name: "Milestone" })).toHaveAttribute(
    "href",
    `/initiatives/${initiative}?workspaceId=w%201#milestone-${milestone}`
  );
  expect(screen.getByRole("link", { name: "Equipment" })).toHaveAttribute(
    "href",
    "/equipment/item-1?workspaceId=w%201"
  );
  expect(screen.getByText("Milestone · Source unavailable")).toBeInTheDocument();
});

it("does not link a pasted initiative URL, because milestones link tasks themselves", async () => {
  const addSource = await open([{ kind: "equipment", id: "item-1", status: "available" }]);
  fireEvent.change(screen.getByLabelText("Record link"), {
    target: { value: `/initiatives/${initiative}` },
  });
  fireEvent.click(screen.getByRole("button", { name: "Link source" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Enter a booking");
  expect(addSource).not.toHaveBeenCalled();
});
