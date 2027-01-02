import type { ApiClient } from "@corely/auth-client";
import {
  InitiativeHistorySchema,
  InitiativeListSchema,
  InitiativeStaffOptionsSchema,
  InitiativeViewSchema,
} from "@corely/contracts";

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
      InitiativeViewSchema.parse(
        await request(
          path,
          {
            method,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
          undefined,
          key
        )
      ),
  };
}
export type InitiativesClient = ReturnType<typeof createInitiativesClient>;
