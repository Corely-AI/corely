import type { ApiClient } from "@corely/auth-client";
import {
  InitiativeProgressDraftSchema,
  InitiativeTasksSchema,
  InitiativeHistorySchema,
  InitiativeListSchema,
  InitiativeStaffOptionsSchema,
  InitiativeViewSchema,
  type CreateMilestoneTask,
} from "@corely/contracts";
import { createTasksClient } from "../tasks/tasks-client";

export interface InitiativeListFilter {
  q: string;
  status: string;
  archived: "active" | "archived" | "all";
  page: number;
}

/** Paths are relative to `/initiatives`; every command carries an Idempotency-Key. */
export function createInitiativesClient(api: Pick<ApiClient, "request">, workspaceId: string) {
  async function request(
    path: string,
    options: RequestInit = {},
    signal?: AbortSignal,
    idempotencyKey?: string
  ): Promise<unknown> {
    if (!workspaceId) {
      throw new Error("Workspace required");
    }
    return api.request(
      `/initiatives${path}`,
      { ...options, headers: { ...options.headers, "X-Workspace-Id": workspaceId } },
      { workspaceScope: "none", signal, idempotencyKey }
    );
  }
  const id = encodeURIComponent;
  const write = (method: string, path: string, body: unknown, key: string) =>
    request(
      path,
      {
        method,
        headers: { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      undefined,
      key
    );
  const tasks = createTasksClient(api, workspaceId);
  const milestonePath = (initiativeId: string, milestoneId: string) =>
    `/${id(initiativeId)}/milestones/${id(milestoneId)}`;
  return {
    list: async (filter: InitiativeListFilter, signal: AbortSignal) => {
      const params = new URLSearchParams({
        archived: filter.archived,
        page: String(filter.page),
        pageSize: "25",
        ...(filter.q.trim() ? { q: filter.q.trim() } : {}),
        ...(filter.status ? { status: filter.status } : {}),
      });
      return InitiativeListSchema.parse(await request(`?${params}`, {}, signal));
    },
    detail: async (initiativeId: string, signal: AbortSignal) =>
      InitiativeViewSchema.parse(await request(`/${id(initiativeId)}`, {}, signal)),
    history: async (initiativeId: string, signal: AbortSignal) =>
      InitiativeHistorySchema.parse(await request(`/${id(initiativeId)}/history`, {}, signal)),
    staffOptions: async (signal: AbortSignal) =>
      InitiativeStaffOptionsSchema.parse(await request("/staff-options", {}, signal)),
    /** Creates (`POST ""`), updates (`PATCH /:id`) or changes the lifecycle (`POST /:id/…`). */
    command: async (method: "POST" | "PATCH", path: string, body: unknown, key: string) =>
      InitiativeViewSchema.parse(await write(method, path, body, key)),
    /** Linked tasks as Tasks returns them to this reader. */
    tasks: async (initiativeId: string, signal: AbortSignal) =>
      InitiativeTasksSchema.parse(await request(`/${id(initiativeId)}/tasks`, {}, signal)),
    createTask: async (
      initiativeId: string,
      milestoneId: string,
      task: CreateMilestoneTask,
      key: string
    ) =>
      InitiativeTasksSchema.parse(
        await write("POST", `${milestonePath(initiativeId, milestoneId)}/tasks`, task, key)
      ),
    linkTask: async (initiativeId: string, milestoneId: string, taskId: string, key: string) =>
      InitiativeTasksSchema.parse(
        await write(
          "POST",
          `${milestonePath(initiativeId, milestoneId)}/task-links`,
          { taskId },
          key
        )
      ),
    unlinkTask: async (initiativeId: string, taskId: string, key: string) =>
      InitiativeTasksSchema.parse(
        await write("DELETE", `/${id(initiativeId)}/task-links/${id(taskId)}`, undefined, key)
      ),
    /** Asks the assistant for a summary to check. Nothing is saved, so there is no key. */
    draftProgress: async (initiativeId: string, signal: AbortSignal) => {
      if (!workspaceId) {
        throw new Error("Workspace required");
      }
      return InitiativeProgressDraftSchema.parse(
        await api.request(
          `/copilot/initiatives/${id(initiativeId)}/progress-draft`,
          { method: "POST", headers: { "X-Workspace-Id": workspaceId }, cache: "no-store" },
          { workspaceScope: "none", signal }
        )
      );
    },
    /** Both read Tasks directly, so its own permissions decide what is offered. */
    searchTasks: (q: string, page: number, signal: AbortSignal) =>
      tasks.list(
        new URLSearchParams({ q: q.trim(), page: String(page), pageSize: "50" }).toString(),
        signal
      ),
    taskAssignees: (signal: AbortSignal) => tasks.assignees(signal),
  };
}
export type InitiativesClient = ReturnType<typeof createInitiativesClient>;
