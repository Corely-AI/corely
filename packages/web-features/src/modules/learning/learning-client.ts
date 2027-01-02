import type { ApiClient } from "@corely/auth-client";
import {
  AssignTrainingResultSchema,
  MyTrainingSchema,
  TrainingAssignOptionsSchema,
  TrainingAssignmentListSchema,
  TrainingAssignmentViewSchema,
  TrainingPathListSchema,
  TrainingPathViewSchema,
  TrainingProcedureOptionsSchema,
  TrainingStaffOptionsSchema,
  type TrainingAssignmentFilter,
  type TrainingPathStatusFilter,
} from "@corely/contracts";

export interface PathListFilter {
  q: string;
  status: TrainingPathStatusFilter;
  page: number;
}

export interface RecordListFilter {
  status: TrainingAssignmentFilter;
  page: number;
}

/** Paths are relative to `/learning`; every command carries an Idempotency-Key. */
export function createLearningClient(api: Pick<ApiClient, "request">, workspaceId: string) {
  async function request(
    path: string,
    options: RequestInit = {},
    signal?: AbortSignal,
    key?: string
  ): Promise<unknown> {
    if (!workspaceId) {
      throw new Error("Workspace required");
    }
    return api.request(
      `/learning${path}`,
      { ...options, headers: { ...options.headers, "X-Workspace-Id": workspaceId } },
      { workspaceScope: "none", signal, idempotencyKey: key }
    );
  }
  const id = encodeURIComponent;
  const post = (path: string, body: unknown, key: string) =>
    request(
      path,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      undefined,
      key
    );
  return {
    listPaths: async (filter: PathListFilter, signal: AbortSignal) => {
      const params = new URLSearchParams({
        status: filter.status,
        page: String(filter.page),
        pageSize: "25",
        ...(filter.q.trim() ? { q: filter.q.trim() } : {}),
      });
      return TrainingPathListSchema.parse(await request(`/paths?${params}`, {}, signal));
    },
    path: async (pathId: string, signal: AbortSignal) =>
      TrainingPathViewSchema.parse(await request(`/paths/${id(pathId)}`, {}, signal)),
    procedureOptions: async (query: string, signal: AbortSignal) =>
      TrainingProcedureOptionsSchema.parse(
        await request(`/procedure-options?${new URLSearchParams({ query })}`, {}, signal)
      ),
    /** Current staff a training owner can name as reviewer. */
    staffOptions: async (signal: AbortSignal) =>
      TrainingStaffOptionsSchema.parse(await request("/staff-options", {}, signal)),
    myTraining: async (signal: AbortSignal) =>
      MyTrainingSchema.parse(await request("/my-training", {}, signal)),
    assignments: async (filter: RecordListFilter, signal: AbortSignal) => {
      const params = new URLSearchParams({
        status: filter.status,
        page: String(filter.page),
        pageSize: "25",
      });
      return TrainingAssignmentListSchema.parse(
        await request(`/assignments?${params}`, {}, signal)
      );
    },
    assignment: async (assignmentId: string, signal: AbortSignal) =>
      TrainingAssignmentViewSchema.parse(
        await request(`/assignments/${id(assignmentId)}`, {}, signal)
      ),
    assignOptions: async (signal: AbortSignal) =>
      TrainingAssignOptionsSchema.parse(await request("/assign-options", {}, signal)),
    assign: async (
      body: { pathId: string; staffIds: string[]; dueDate: string | null; language: string },
      key: string
    ) => AssignTrainingResultSchema.parse(await post("/assignments", body, key)),
    /** Record-returning commands: attest a step, confirm and withdraw. */
    assignmentCommand: async (
      assignmentId: string,
      action: string,
      body: { version: number; procedureVersion?: number | null },
      key: string
    ) =>
      TrainingAssignmentViewSchema.parse(
        await post(`/assignments/${id(assignmentId)}/${action}`, body, key)
      ),
    /** Path-returning commands: create, update, publish, archive and name a reviewer. */
    pathCommand: async (method: "POST" | "PATCH", path: string, body: unknown, key: string) =>
      TrainingPathViewSchema.parse(
        await request(
          `/paths${path}`,
          { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
          undefined,
          key
        )
      ),
  };
}
export type LearningClient = ReturnType<typeof createLearningClient>;
