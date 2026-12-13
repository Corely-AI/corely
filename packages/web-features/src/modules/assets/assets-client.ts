import type { ApiClient } from "@corely/auth-client";
import {
  CustodyListSchema,
  CustodyStaffOptionsSchema,
  EquipmentCustodySchema,
  EquipmentHistorySchema,
  EquipmentListSchema,
  EquipmentLookupSchema,
  EquipmentViewSchema,
  MyCustodySchema,
  type EquipmentIdentifierKind,
} from "@corely/contracts";

export interface EquipmentListFilter {
  q: string;
  archived: "active" | "archived" | "all";
  status: string;
  condition: string;
  page: number;
}

export interface CustodyListFilter {
  state: "active" | "returned" | "all";
  departedOnly: boolean;
  page: number;
}

/** Equipment paths are relative to `/assets/equipment`; every command carries an Idempotency-Key. */
export function createAssetsClient(api: Pick<ApiClient, "request">, workspaceId: string) {
  async function request<T = unknown>(
    path: string,
    options: RequestInit = {},
    signal?: AbortSignal,
    key?: string,
    parseJson = true,
    base = "/assets/equipment"
  ): Promise<T> {
    if (!workspaceId) {
      throw new Error("Workspace required");
    }
    return api.request<T>(
      `${base}${path}`,
      { ...options, headers: { ...options.headers, "X-Workspace-Id": workspaceId } },
      { workspaceScope: "none", signal, idempotencyKey: key, parseJson }
    );
  }
  const id = encodeURIComponent;
  const custodyGet = (path: string, signal?: AbortSignal) =>
    request(path, {}, signal, undefined, true, "/assets/custody");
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
    custody: async (equipmentId: string, signal: AbortSignal) =>
      EquipmentCustodySchema.parse(await request(`/${id(equipmentId)}/custody`, {}, signal)),
    /** Assign (`""`), `/:assignmentId/handover` or `/:assignmentId/return`. */
    custodyCommand: async (equipmentId: string, path: string, body: unknown, key: string) =>
      EquipmentCustodySchema.parse(await post(`/${id(equipmentId)}/custody${path}`, body, key)),
    staffOptions: async () => CustodyStaffOptionsSchema.parse(await custodyGet("/staff-options")),
    custodyList: async (filter: CustodyListFilter, signal: AbortSignal) => {
      const params = new URLSearchParams({
        state: filter.state,
        page: String(filter.page),
        pageSize: "25",
        ...(filter.departedOnly ? { departed: "true" } : {}),
      });
      return CustodyListSchema.parse(await custodyGet(`?${params}`, signal));
    },
    myCustody: async (signal: AbortSignal) =>
      MyCustodySchema.parse(await custodyGet("/mine", signal)),
    acknowledge: async (equipmentId: string, assignmentId: string, version: number, key: string) =>
      MyCustodySchema.parse(
        await post(`/${id(equipmentId)}/custody/${id(assignmentId)}/acknowledge`, { version }, key)
      ),
    list: async (filter: EquipmentListFilter, signal: AbortSignal) => {
      const params = new URLSearchParams({
        archived: filter.archived,
        page: String(filter.page),
        pageSize: "25",
      });
      for (const name of ["q", "status", "condition"] as const) {
        if (filter[name].trim()) {
          params.set(name, filter[name].trim());
        }
      }
      return EquipmentListSchema.parse(await request(`?${params}`, {}, signal));
    },
    lookup: async (identifier: string, signal?: AbortSignal, kind?: EquipmentIdentifierKind) => {
      const params = new URLSearchParams({ identifier });
      if (kind) {
        params.set("kind", kind);
      }
      return EquipmentLookupSchema.parse(await request(`/lookup?${params}`, {}, signal));
    },
    detail: async (equipmentId: string, signal: AbortSignal) =>
      EquipmentViewSchema.parse(await request(`/${id(equipmentId)}`, {}, signal)),
    history: async (equipmentId: string, signal: AbortSignal) =>
      EquipmentHistorySchema.parse(await request(`/${id(equipmentId)}/history`, {}, signal)),
    /** Equipment-returning commands: create, update, archive, restore, document upload/removal. */
    command: async (
      method: "POST" | "PATCH" | "DELETE",
      path: string,
      body: unknown,
      key: string
    ) =>
      EquipmentViewSchema.parse(
        await request(
          path,
          { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
          undefined,
          key
        )
      ),
    downloadDocument: async (equipmentId: string, documentId: string) => {
      const response = await request<Response>(
        `/${id(equipmentId)}/documents/${id(documentId)}`,
        { method: "GET" },
        undefined,
        undefined,
        false
      );
      return response.blob();
    },
  };
}
export type AssetsClient = ReturnType<typeof createAssetsClient>;
