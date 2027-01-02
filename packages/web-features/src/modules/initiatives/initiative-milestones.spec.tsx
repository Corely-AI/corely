import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { InitiativeDetail } from "./initiative-detail";
import {
  callTask,
  initiativeId,
  initiativeTasks,
  initiativeView,
  lease,
  mila,
  mockClient,
  opening,
} from "./initiatives-fixtures";
import type { InitiativesClient } from "./initiatives-client";

const view = (overrides = {}) =>
  initiativeView({ milestones: [lease, opening], version: 4, ...overrides });

async function setup(overrides: Partial<InitiativesClient> = {}, locale = "en") {
  const client = mockClient({ detail: vi.fn(async () => view()), ...overrides });
  render(
    <MemoryRouter>
      <InitiativeDetail client={client} initiativeId={initiativeId} locale={locale} />
    </MemoryRouter>
  );
  await screen.findByRole("heading", { level: 3, name: "Sign lease" });
  return client;
}
const card = (name: string) => {
  const item = screen.getByRole("heading", { level: 3, name }).closest("li");
  if (!item) {
    throw new Error(`No milestone card for ${name}`);
  }
  return within(item);
};

describe("Initiative milestones", () => {
  it("shows ordered milestones with their state and live tasks", async () => {
    await setup();
    const headings = screen.getAllByRole("heading", { level: 3 });
    expect(headings.map((heading) => heading.textContent)).toEqual(["Sign lease", "Open doors"]);
    const task = await card("Sign lease").findByRole("link", { name: "Call the landlord" });
    expect(task).toHaveAttribute("href", `/tasks?task=${callTask.id}`);
    expect(card("Sign lease").getByText("Target date: Feb 1, 2027")).toBeInTheDocument();
    expect(
      card("Sign lease").getByText(/Mila Member · Due: Jan 20, 2027, 9:00/)
    ).toBeInTheDocument();
    expect(card("Open doors").getByText("Reached")).toBeInTheDocument();
    expect(card("Open doors").getByText("No tasks yet.")).toBeInTheDocument();
  });

  it("shows open, overdue and completed counts per milestone and marks overdue tasks", async () => {
    await setup({
      tasks: vi.fn(async () =>
        initiativeTasks({
          items: [{ ...callTask, overdue: true }],
          progress: [
            { milestoneId: lease.id, open: 3, completed: 2, overdue: 1 },
            { milestoneId: opening.id, open: 0, completed: 0, overdue: 0 },
          ],
          hidden: [{ milestoneId: lease.id, count: 1 }],
        })
      ),
    });
    expect(
      await card("Sign lease").findByText("Open: 3 · Overdue: 1 · Completed: 2")
    ).toBeInTheDocument();
    expect(card("Sign lease").getByText("Overdue")).toBeInTheDocument();
    expect(card("Sign lease").getByText(/^1 linked task is hidden/)).toBeInTheDocument();
    expect(screen.getByText("Milestones reached: 1 of 2")).toBeInTheDocument();
  });

  it("adds, reorders, reaches and removes milestones at the loaded version", async () => {
    const command = vi.fn<InitiativesClient["command"]>(async () => view());
    await setup({ command });
    fireEvent.click(screen.getByRole("button", { name: "Add milestone" }));
    fireEvent.change(screen.getByLabelText("Milestone name"), { target: { value: " Paint " } });
    fireEvent.submit(screen.getByRole("form", { name: "Add milestone" }));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole("button", { name: "Move down: Sign lease" }));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(card("Open doors").getByRole("button", { name: "Mark as open" })).toBeEnabled()
    );
    fireEvent.click(card("Open doors").getByRole("button", { name: "Mark as open" }));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(3));
    await waitFor(() =>
      expect(card("Sign lease").getByRole("button", { name: "Remove" })).toBeEnabled()
    );
    fireEvent.click(card("Sign lease").getByRole("button", { name: "Remove" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Its tasks stay in Tasks");
    expect(command).toHaveBeenCalledTimes(3);
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(command).toHaveBeenCalledTimes(4));

    const base = `/${initiativeId}/milestones`;
    expect(command.mock.calls.map(([method, path, body]) => [method, path, body])).toEqual([
      ["POST", base, { version: 4, name: "Paint", targetDate: null }],
      ["POST", `${base}/order`, { version: 4, milestoneIds: [opening.id, lease.id] }],
      ["POST", `${base}/${opening.id}/reopen`, { version: 4 }],
      ["POST", `${base}/${lease.id}/remove`, { version: 4 }],
    ]);
  });

  it("creates a task through Tasks and reuses the key when it is retried", async () => {
    const createTask = vi
      .fn<InitiativesClient["createTask"]>()
      .mockRejectedValueOnce({ status: 503 })
      .mockResolvedValueOnce(
        initiativeTasks({ items: [{ ...callTask, id: lease.id, title: "Measure rooms" }] })
      );
    await setup({ createTask });
    fireEvent.click(await card("Sign lease").findByRole("button", { name: "Add task" }));
    const form = await screen.findByRole("form", { name: "Add task" });
    fireEvent.change(within(form).getByLabelText("Task"), { target: { value: "Measure rooms" } });
    fireEvent.change(within(form).getByLabelText("Assignee"), { target: { value: mila.staffId } });
    expect(within(form).getByLabelText("Due (optional)")).toHaveAccessibleDescription(
      /time zone of your device/
    );
    expect(screen.getByText(/shown in the time zone of the workspace: UTC/)).toBeInTheDocument();
    fireEvent.submit(form);
    expect(await screen.findByRole("alert")).toHaveTextContent("Your input is kept");
    expect(within(form).getByLabelText("Task")).toHaveValue("Measure rooms");
    fireEvent.submit(form);
    expect(await screen.findByRole("link", { name: "Measure rooms" })).toBeInTheDocument();
    const [first, second] = createTask.mock.calls;
    expect(first.slice(0, 3)).toEqual([
      initiativeId,
      lease.id,
      { title: "Measure rooms", ownerStaffId: mila.staffId, dueAt: null },
    ]);
    expect(second[3]).toBe(first[3]);
  });

  it("keeps an open form when a task is unlinked or another milestone is reached", async () => {
    const command = vi.fn<InitiativesClient["command"]>(async () => view({ version: 5 }));
    const client = await setup({ command });
    fireEvent.click(await card("Sign lease").findByRole("button", { name: "Add task" }));
    fireEvent.change(await screen.findByLabelText("Task"), { target: { value: "Measure rooms" } });
    fireEvent.click(screen.getByRole("button", { name: "Unlink: Call the landlord" }));
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Call the landlord" })).not.toBeInTheDocument()
    );
    expect(client.unlinkTask).toHaveBeenCalled();
    expect(screen.getByLabelText("Task")).toHaveValue("Measure rooms");
    const reopen = card("Open doors").getByRole("button", { name: "Mark as open" });
    await waitFor(() => expect(reopen).toBeEnabled());
    fireEvent.click(reopen);
    expect(screen.getByRole("button", { name: "Add milestone" })).toBeDisabled();
    await waitFor(() => expect(client.tasks).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText("Task")).toHaveValue("Measure rooms");
  });

  it("does not replace the answer to a command with an older read", async () => {
    let answerRead: (tasks: ReturnType<typeof initiativeTasks>) => void = () => undefined;
    const tasks = vi
      .fn<InitiativesClient["tasks"]>()
      .mockResolvedValueOnce(initiativeTasks())
      .mockReturnValueOnce(new Promise((resolve) => (answerRead = resolve)));
    await setup({ tasks, command: vi.fn(async () => view({ version: 5 })) });
    await card("Sign lease").findByRole("link", { name: "Call the landlord" });
    fireEvent.click(card("Open doors").getByRole("button", { name: "Mark as open" }));
    await waitFor(() => expect(tasks).toHaveBeenCalledTimes(2));
    const unlink = screen.getByRole("button", { name: "Unlink: Call the landlord" });
    await waitFor(() => expect(unlink).toBeEnabled());
    fireEvent.click(unlink);
    await waitFor(() => expect(unlink).not.toBeInTheDocument());
    await act(async () => answerRead(initiativeTasks()));
    expect(screen.queryByRole("link", { name: "Call the landlord" })).not.toBeInTheDocument();
  });

  it("hides an open form while the initiative is completed and keeps its text", async () => {
    const command = vi
      .fn<InitiativesClient["command"]>()
      .mockRejectedValueOnce({ status: 409 })
      .mockResolvedValueOnce(view({ version: 6 }));
    const detail = vi
      .fn<InitiativesClient["detail"]>()
      .mockResolvedValueOnce(view())
      .mockResolvedValueOnce(view({ status: "COMPLETED", version: 5 }));
    await setup({ command, detail });
    fireEvent.click(screen.getByRole("button", { name: "Add milestone" }));
    fireEvent.change(screen.getByLabelText("Milestone name"), { target: { value: "Paint" } });
    fireEvent.submit(screen.getByRole("form", { name: "Add milestone" }));
    fireEvent.click(await screen.findByRole("button", { name: "Load the current version" }));
    expect(await screen.findByText(/Reopen or restore it to continue/)).toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    expect(await screen.findByRole("form", { name: "Add milestone" })).toBeInTheDocument();
    expect(screen.getByLabelText("Milestone name")).toHaveValue("Paint");
  });

  it("keeps the record readable when only the manage permission was withdrawn", async () => {
    const detail = vi
      .fn<InitiativesClient["detail"]>()
      .mockResolvedValueOnce(view())
      .mockResolvedValueOnce(view({ access: { canManage: false } }));
    await setup({ detail, command: vi.fn().mockRejectedValue({ status: 403 }) });
    fireEvent.click(screen.getByRole("button", { name: "Add milestone" }));
    fireEvent.change(screen.getByLabelText("Milestone name"), { target: { value: "Paint" } });
    fireEvent.submit(screen.getByRole("form", { name: "Add milestone" }));
    expect(await screen.findByText(/no longer have permission/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Milestone name")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 3, name: "Sign lease" })).toBeInTheDocument();
  });

  it("looks past linked tasks when it offers tasks to link", async () => {
    const searchTasks = vi.fn<InitiativesClient["searchTasks"]>(async (_query, page) => ({
      items: [
        {
          ...callTask,
          id: page === 1 ? callTask.id : opening.id,
          title: page === 1 ? "Call the landlord" : "Order paint",
          workspaceId: "w",
          ownerStaffId: mila.staffId,
          version: 1,
          createdAt: "2027-01-02T09:00:00.000Z",
          updatedAt: "2027-01-02T09:00:00.000Z",
          completedAt: null,
        },
      ],
      total: 2,
      page,
      pageSize: 1,
      capabilities: { manage: false, completeOwn: true },
    }));
    await setup({ searchTasks });
    fireEvent.click(await card("Sign lease").findByRole("button", { name: "Link a task" }));
    expect(await screen.findByRole("button", { name: "Link: Order paint" })).toBeInTheDocument();
    expect(searchTasks.mock.calls.map(([, page]) => page)).toEqual([1, 2]);
  });

  it("links a task found in Tasks, leaves out linked ones and explains a rejection", async () => {
    const found = {
      ...callTask,
      id: opening.id,
      title: "Order paint",
      workspaceId: "w",
      ownerStaffId: mila.staffId,
      version: 1,
      createdAt: "2027-01-02T09:00:00.000Z",
      updatedAt: "2027-01-02T09:00:00.000Z",
      completedAt: null,
    };
    const searchTasks = vi.fn<InitiativesClient["searchTasks"]>(async () => ({
      items: [{ ...found, id: callTask.id, title: "Call the landlord" }, found],
      total: 2,
      page: 1,
      pageSize: 20,
      capabilities: { manage: false, completeOwn: true },
    }));
    const linkTask = vi
      .fn<InitiativesClient["linkTask"]>()
      .mockRejectedValueOnce({ status: 400, code: "Initiatives:TASK_UNAVAILABLE" })
      .mockResolvedValueOnce(initiativeTasks());
    await setup({ searchTasks, linkTask });
    fireEvent.click(await card("Sign lease").findByRole("button", { name: "Link a task" }));
    const link = await screen.findByRole("button", { name: "Link: Order paint" });
    expect(screen.queryByRole("button", { name: "Link: Call the landlord" })).toBeNull();
    fireEvent.click(link);
    expect(await screen.findByRole("alert")).toHaveTextContent("do not have access to it");
    await waitFor(() => expect(link).toBeEnabled());
    fireEvent.click(link);
    await waitFor(() =>
      expect(screen.queryByRole("region", { name: "Link a task" })).not.toBeInTheDocument()
    );
    expect(linkTask.mock.calls[1].slice(0, 3)).toEqual([initiativeId, lease.id, found.id]);
  });

  it("says when linked tasks are hidden and offers a member no changes", async () => {
    await setup({
      detail: vi.fn(async () => view({ access: { canManage: false } })),
      tasks: vi.fn(async () =>
        initiativeTasks({
          items: [],
          hidden: [{ milestoneId: lease.id, count: 2 }],
          access: { canCreate: false, canLink: false },
        })
      ),
    });
    expect(await screen.findByText(/^2 linked tasks are hidden/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("keeps milestones readable when Tasks is unavailable or fails", async () => {
    const tasks = vi
      .fn<InitiativesClient["tasks"]>()
      .mockRejectedValueOnce({ status: 500 })
      .mockResolvedValueOnce(
        initiativeTasks({
          available: false,
          items: [],
          access: { canCreate: false, canLink: false },
        })
      );
    await setup({ tasks }, "de");
    expect(await screen.findByRole("alert")).toHaveTextContent("konnten nicht geladen werden");
    fireEvent.click(screen.getByRole("button", { name: "Erneut versuchen" }));
    expect(await screen.findByText(/keinen Zugriff auf Aufgaben/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Aufgabe hinzufügen" })).toBeNull();
    expect(screen.getByRole("heading", { level: 3, name: "Sign lease" })).toBeInTheDocument();
  });

  it("sends only the edited milestone field over someone else's change", async () => {
    const command = vi
      .fn<InitiativesClient["command"]>()
      .mockRejectedValueOnce({ status: 409, code: "Initiatives:STALE_VERSION" })
      .mockResolvedValueOnce(view({ version: 6 }));
    const theirs = { ...lease, targetDate: "2027-03-01" };
    const detail = vi
      .fn<InitiativesClient["detail"]>()
      .mockResolvedValueOnce(view())
      .mockResolvedValueOnce(view({ milestones: [theirs, opening], version: 5 }));
    await setup({ command, detail });
    fireEvent.click(card("Sign lease").getByRole("button", { name: "Edit" }));
    const name = screen.getByLabelText("Milestone name");
    fireEvent.change(name, { target: { value: "Sign the lease" } });
    const form = screen.getByRole("form", { name: "Edit milestone" });
    fireEvent.submit(form);
    expect(name).toBeDisabled();
    fireEvent.click(await screen.findByRole("button", { name: "Load the current version" }));
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(name).toHaveValue("Sign the lease");
    fireEvent.submit(form);
    await waitFor(() =>
      expect(command.mock.calls[1]?.[2]).toEqual({
        version: 5,
        name: "Sign the lease",
        targetDate: "2027-03-01",
      })
    );
  });

  it("offers the current version when the initiative changed in the meantime", async () => {
    const command = vi
      .fn<InitiativesClient["command"]>()
      .mockRejectedValueOnce({ status: 409, code: "Initiatives:MILESTONE_NOT_FOUND" });
    const detail = vi
      .fn<InitiativesClient["detail"]>()
      .mockResolvedValueOnce(view())
      .mockResolvedValueOnce(view({ version: 5, milestones: [lease] }));
    await setup({ command, detail });
    fireEvent.click(card("Open doors").getByRole("button", { name: "Mark as open" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("was removed in the meantime");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Load the current version" })).toBeEnabled()
    );
    fireEvent.click(screen.getByRole("button", { name: "Load the current version" }));
    await waitFor(() => expect(screen.queryByText("Open doors")).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
  });
});
