import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TaskContext } from "@corely/contracts";
import { TaskContextPanel } from "./task-context-panel";
import type { TaskContextClient } from "./tasks-client";

const taskId = "35f708b5-cbda-4bc1-bcee-51506c9e6018";
const meetingId = "3a1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";

const context = (sources: TaskContext["sources"] = []): TaskContext => ({
  comments: [],
  files: [],
  sources,
});
function mockClient(overrides: Partial<TaskContextClient> = {}): TaskContextClient {
  return {
    get: vi.fn(async () => context()),
    comment: vi.fn(async () => context()),
    addSource: vi.fn(async () => context()),
    upload: vi.fn(async () => context()),
    download: vi.fn(async () => new Blob()),
    ...overrides,
  };
}
/** Renders the panel and opens its disclosure, which starts the load. */
function open(client: TaskContextClient, locale = "en", canWrite = false) {
  const { container } = render(
    <TaskContextPanel
      client={client}
      taskId={taskId}
      workspaceId="workspace 1"
      locale={locale}
      canWrite={canWrite}
    />
  );
  const details = container.querySelector("details") as HTMLDetailsElement;
  details.open = true;
  fireEvent(details, new Event("toggle"));
}

describe("Task context sources", () => {
  it("shows the meeting a task came from as a link to that meeting", async () => {
    open(
      mockClient({
        get: vi.fn(async () =>
          context([
            { kind: "meeting", id: meetingId, status: "available" },
            { kind: "procedure", id: "opening-checklist", status: "available" },
          ])
        ),
      })
    );
    expect(await screen.findByRole("link", { name: "Meeting" })).toHaveAttribute(
      "href",
      `/team-meetings/${meetingId}?workspaceId=workspace%201`
    );
    expect(screen.getByRole("link", { name: "Procedure" })).toHaveAttribute(
      "href",
      "/knowledge/published/opening-checklist?workspaceId=workspace%201"
    );
  });

  it("names a meeting the reader may not open without linking to it", async () => {
    open(
      mockClient({ get: vi.fn(async () => context([{ kind: "meeting", status: "unavailable" }])) })
    );
    expect(await screen.findByText("Meeting · Source unavailable")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it.each([
    ["de", "Besprechung", /Buchung, Anfrage, Ausstattung, Besprechung oder/],
    ["vi", "Cuộc họp", /thiết bị, cuộc họp hoặc quy trình/],
  ])("labels the meeting source in %s", async (locale, label, hint) => {
    open(
      mockClient({
        get: vi.fn(async () => context([{ kind: "meeting", id: meetingId, status: "available" }])),
      }),
      locale,
      true
    );
    expect(await screen.findByRole("link", { name: label })).toBeInTheDocument();
    const link = screen.getAllByRole("textbox").at(-1) as HTMLInputElement;
    fireEvent.change(link, { target: { value: "/somewhere/else" } });
    fireEvent.submit(link.closest("form") as HTMLFormElement);
    expect(await screen.findByRole("alert")).toHaveTextContent(hint);
  });

  it("links a pasted meeting address and refuses addresses it does not know", async () => {
    const addSource = vi.fn<TaskContextClient["addSource"]>(async () =>
      context([{ kind: "meeting", id: meetingId, status: "available" }])
    );
    open(mockClient({ addSource }), "en", true);
    const field = await screen.findByLabelText("Record link");
    const form = within(field.closest("form") as HTMLFormElement);
    fireEvent.change(field, {
      target: { value: `https://elsewhere.example/team-meetings/${meetingId}` },
    });
    fireEvent.click(form.getByRole("button", { name: "Link source" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Enter a booking, request, equipment, meeting or published procedure URL from this workspace."
    );
    expect(addSource).not.toHaveBeenCalled();

    fireEvent.change(field, {
      target: { value: `${window.location.origin}/team-meetings/${meetingId}` },
    });
    fireEvent.click(form.getByRole("button", { name: "Link source" }));
    expect(await screen.findByRole("link", { name: "Meeting" })).toBeInTheDocument();
    expect(addSource).toHaveBeenCalledWith(
      taskId,
      { kind: "meeting", id: meetingId },
      expect.any(String)
    );
    await waitFor(() => expect(field).toHaveValue(""));
  });
});

const initiative = "6f1c5b3e-2a4d-4b8e-9c1f-0a2b3c4d5e6f";
const milestone = "11111111-2a4d-4b8e-9c1f-0a2b3c4d5e6f";

async function openWithSources(sources: TaskContext["sources"]) {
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
  await openWithSources([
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
  const addSource = await openWithSources([
    { kind: "equipment", id: "item-1", status: "available" },
  ]);
  fireEvent.change(screen.getByLabelText("Record link"), {
    target: { value: `/initiatives/${initiative}` },
  });
  fireEvent.click(screen.getByRole("button", { name: "Link source" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Enter a booking");
  expect(addSource).not.toHaveBeenCalled();
});
