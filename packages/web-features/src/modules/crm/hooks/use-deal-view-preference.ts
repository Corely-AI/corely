import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";

export type DealView = "list" | "board";

export function resolveDealView(params: URLSearchParams, preference: string | null): DealView {
  const requested = params.get("view");
  if (requested === "list" || requested === "board") {
    return requested;
  }
  if (
    ["savedView", "sort", "direction", "columns", "cursor", "q", "stage", "status", "owner"].some(
      (key) => params.has(key)
    )
  ) {
    return "list";
  }
  return preference === "list" ? "list" : "board";
}

export function useDealViewPreference(params: URLSearchParams) {
  const { user } = useAuth();
  const { activeWorkspaceId } = useWorkspace();
  const key =
    user?.userId && activeWorkspaceId
      ? `corely:crm-deal-view:${JSON.stringify([user.userId, activeWorkspaceId])}`
      : undefined;
  let preference: string | null = null;
  try {
    if (key) {
      preference = window.localStorage.getItem(key);
    }
  } catch {
    // URL controls remain usable when browser storage is blocked.
  }

  function rememberView(view: DealView) {
    try {
      if (key) {
        window.localStorage.setItem(key, view);
      }
    } catch {
      // The explicit choice is still reflected in the URL.
    }
  }

  return { view: resolveDealView(params, preference), rememberView };
}
