import type { ApiClient } from "@corely/auth-client";
import {
  RosterPeriodListSchema,
  RosterPeriodViewSchema,
  RosterPublicationListSchema,
  RosterPublicationSchema,
  ShiftTemplateListSchema,
  ShiftTemplateSchema,
  ShiftsStaffOptionListSchema,
} from "@corely/contracts";

/** Command paths are relative to `/shifts`; every command carries an Idempotency-Key. */
export function createShiftsClient(api: Pick<ApiClient, "request">, workspaceId: string) {
  async function request(
    path: string,
    options: RequestInit = {},
    signal?: AbortSignal,
    key?: string
  ) {
    if (!workspaceId) {
      throw new Error("Workspace required");
    }
    return api.request(
      `/shifts${path}`,
      { ...options, headers: { ...options.headers, "X-Workspace-Id": workspaceId } },
      { workspaceScope: "none", signal, idempotencyKey: key }
    );
  }
  const send = (method: "POST" | "PATCH", path: string, body: unknown, key: string) =>
    request(
      path,
      { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
      undefined,
      key
    );
  return {
    listPeriods: async (status: string, page: number, signal: AbortSignal) =>
      RosterPeriodListSchema.parse(
        await request(
          `/periods?${new URLSearchParams({ status, page: String(page), pageSize: "25" })}`,
          {},
          signal
        )
      ),
    period: async (id: string, signal: AbortSignal) =>
      RosterPeriodViewSchema.parse(await request(`/periods/${encodeURIComponent(id)}`, {}, signal)),
    publications: async (id: string, signal: AbortSignal) =>
      RosterPublicationListSchema.parse(
        await request(`/periods/${encodeURIComponent(id)}/publications`, {}, signal)
      ),
    publication: async (id: string, version: number, signal: AbortSignal) =>
      RosterPublicationSchema.parse(
        await request(`/periods/${encodeURIComponent(id)}/publications/${version}`, {}, signal)
      ),
    templates: async (signal: AbortSignal) =>
      ShiftTemplateListSchema.parse(await request("/templates", {}, signal)),
    staff: async (signal: AbortSignal) =>
      ShiftsStaffOptionListSchema.parse(await request("/staff", {}, signal)),
    /** Period-returning commands: create, rename, archive, shifts, apply-template, publish. */
    periodCommand: async (method: "POST" | "PATCH", path: string, body: unknown, key: string) =>
      RosterPeriodViewSchema.parse(await send(method, path, body, key)),
    templateCommand: async (method: "POST" | "PATCH", path: string, body: unknown, key: string) =>
      ShiftTemplateSchema.parse(await send(method, path, body, key)),
  };
}
export type ShiftsClient = ReturnType<typeof createShiftsClient>;
