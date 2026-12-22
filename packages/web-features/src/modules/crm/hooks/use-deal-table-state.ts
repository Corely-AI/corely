import { useSearchParams } from "react-router-dom";
import {
  DealPipelineIdSchema,
  DealTableFiltersSchema,
  DealTableStateSchema,
  type DealTableState,
} from "@corely/contracts";

export function useDealTableState(pipelineId: string, view?: "list" | "board") {
  const [params, setParams] = useSearchParams();
  const filters = {
    ...(params.get("q") ? { q: params.get("q") } : {}),
    ...(params.get("status") ? { status: params.get("status") } : {}),
    ...(params.get("stage") ? { stageId: params.get("stage") } : {}),
    ...(params.get("owner") ? { ownerUserId: params.get("owner") } : {}),
  };
  const parsed = DealTableStateSchema.safeParse({
    pipelineId,
    filters,
    ...(params.has("sort") ? { sortBy: params.get("sort") } : {}),
    ...(params.has("direction") ? { sortDirection: params.get("direction") } : {}),
    ...(params.has("columns") ? { columns: params.get("columns")!.split(",") } : {}),
  });
  const state = parsed.success
    ? parsed.data
    : DealTableStateSchema.parse({
        pipelineId: DealPipelineIdSchema.optional().catch(undefined).parse(pipelineId),
        filters: DealTableFiltersSchema.catch({}).parse(filters),
      });
  function update(next: DealTableState, viewId?: string) {
    setParams(
      (previous) => {
        const result = new URLSearchParams(previous);
        for (const key of [
          "q",
          "status",
          "stage",
          "owner",
          "sort",
          "direction",
          "columns",
          "cursor",
          "savedView",
        ]) {
          result.delete(key);
        }
        result.set("pipeline", next.pipelineId);
        if (view) {
          result.set("view", view);
        }
        result.set("sort", next.sortBy);
        result.set("direction", next.sortDirection);
        result.set("columns", next.columns.join(","));
        if (next.filters.q) {
          result.set("q", next.filters.q);
        }
        if (next.filters.status) {
          result.set("status", next.filters.status);
        }
        if (next.filters.stageId) {
          result.set("stage", next.filters.stageId);
        }
        if (next.filters.ownerUserId) {
          result.set("owner", next.filters.ownerUserId);
        }
        const selected = viewId ?? params.get("savedView");
        if (selected) {
          result.set("savedView", selected);
        }
        return result;
      },
      { replace: true }
    );
  }
  function page(cursor?: string) {
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      if (cursor) {
        next.set("cursor", cursor);
      } else {
        next.delete("cursor");
      }
      return next;
    });
  }
  return {
    state,
    update,
    page,
    cursor: params.get("cursor") ?? undefined,
    savedViewId: params.get("savedView") ?? "",
    invalid: !parsed.success,
  };
}
