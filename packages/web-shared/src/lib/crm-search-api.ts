import {
  CrmSearchHitSchema,
  CrmSearchResultSchema,
  CrmFavoritesSchema,
  CrmNoteDetailSchema,
  type CrmNavigationTarget,
  type CrmSearchQuery,
  type ReorderCrmFavorites,
} from "@corely/contracts";
import { apiClient } from "./api-client";
const get = (path: string, signal?: AbortSignal) =>
  apiClient.request<unknown>(path, { method: "GET" }, { signal });
const post = (path: string, body: unknown, signal?: AbortSignal) =>
  apiClient.request<unknown>(path, { method: "POST", body: JSON.stringify(body) }, { signal });
export const crmSearchApi = {
  async search(query: CrmSearchQuery, signal?: AbortSignal) {
    const params = new URLSearchParams({ q: query.q, limit: String(query.limit) });
    if (query.type) {
      params.set("type", query.type);
    }
    return CrmSearchResultSchema.parse(await get("/crm/search?" + params, signal));
  },
  async resolve(target: CrmNavigationTarget, signal?: AbortSignal) {
    return CrmSearchHitSchema.parse(await post("/crm/search/resolve", { target }, signal));
  },
  async favorites(signal?: AbortSignal) {
    return CrmFavoritesSchema.parse(await get("/crm/favorites", signal));
  },
  async favorite(
    action: "add" | "remove",
    target: CrmNavigationTarget,
    idempotencyKey: string,
    signal?: AbortSignal
  ) {
    return CrmFavoritesSchema.parse(
      await post("/crm/favorites/" + action, { target, idempotencyKey }, signal)
    );
  },
  async reorder(input: ReorderCrmFavorites, signal?: AbortSignal) {
    return CrmFavoritesSchema.parse(await post("/crm/favorites/reorder", input, signal));
  },
  async note(id: string, signal?: AbortSignal) {
    return CrmNoteDetailSchema.parse(await get("/crm/notes/" + encodeURIComponent(id), signal));
  },
};
