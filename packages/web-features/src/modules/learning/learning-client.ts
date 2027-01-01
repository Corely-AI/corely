import type { ApiClient } from "@corely/auth-client";
import {
  TrainingPathListSchema,
  TrainingPathViewSchema,
  TrainingProcedureOptionsSchema,
  type TrainingPathStatusFilter,
} from "@corely/contracts";

export interface PathListFilter {
  q: string;
  status: TrainingPathStatusFilter;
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
    /** Path-returning commands: create, update, publish and archive. */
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
