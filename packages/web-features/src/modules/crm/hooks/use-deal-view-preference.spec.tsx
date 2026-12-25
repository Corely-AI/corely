import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveDealView, useDealViewPreference } from "./use-deal-view-preference";
import { defaultDealBoardAppearance, useDealBoardAppearance } from "./use-deal-board-appearance";
import { clearClientLocalData } from "@corely/web-shared/lib/clear-local-data";

const scope = vi.hoisted(() => ({ userId: "rep-a", workspaceId: "workspace-a" }));
vi.mock("@corely/web-shared/lib/auth-provider", () => ({
  useAuth: () => ({ user: { userId: scope.userId } }),
}));
vi.mock("@corely/web-shared/shared/workspaces/workspace-provider", () => ({
  useWorkspace: () => ({ activeWorkspaceId: scope.workspaceId }),
}));

describe("Deal view preference", () => {
  beforeEach(() => {
    localStorage.clear();
    scope.userId = "rep-a";
    scope.workspaceId = "workspace-a";
  });

  it("uses explicit views and preserves implicit List links", () => {
    expect(resolveDealView(new URLSearchParams("pipeline=retail"), null)).toBe("board");
    expect(resolveDealView(new URLSearchParams("savedView=weekly&cursor=next"), "board")).toBe(
      "list"
    );
    expect(resolveDealView(new URLSearchParams("sort=title&view=board"), "list")).toBe("board");
    expect(resolveDealView(new URLSearchParams("view=list"), "board")).toBe("list");
    expect(resolveDealView(new URLSearchParams(), "unrecognized")).toBe("board");
  });

  it("restores each user's preference in the workspace where they chose it", () => {
    const { result, rerender } = renderHook(() => useDealViewPreference(new URLSearchParams()));
    act(() => result.current.rememberView("list"));
    rerender();
    expect(result.current.view).toBe("list");
    scope.workspaceId = "workspace-b";
    rerender();
    expect(result.current.view).toBe("board");
    scope.workspaceId = "workspace-a";
    scope.userId = "rep-b";
    rerender();
    expect(result.current.view).toBe("board");
    scope.userId = "rep-a";
    rerender();
    expect(result.current.view).toBe("list");
  });

  it("honors URL choices when browser storage is blocked", () => {
    const storage = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("Storage blocked");
    });
    try {
      const { result } = renderHook(() => useDealViewPreference(new URLSearchParams("view=list")));
      expect(result.current.view).toBe("list");
    } finally {
      storage.mockRestore();
    }
  });

  it("keeps the view preference through sign-out cleanup without retaining session data", async () => {
    const { result, rerender } = renderHook(() => useDealViewPreference(new URLSearchParams()));
    act(() => result.current.rememberView("list"));
    localStorage.setItem("corely:test-session-cache", "synthetic");
    await clearClientLocalData();
    expect(localStorage.getItem("corely:test-session-cache")).toBeNull();
    rerender();
    expect(result.current.view).toBe("list");
  });
  it("scopes card preferences by user, workspace and pipeline and ignores invalid fields", () => {
    const { result, rerender, unmount } = renderHook(
      ({ pipeline }) => useDealBoardAppearance(pipeline),
      {
        initialProps: { pipeline: "default" },
      }
    );
    const preferred = { groupBy: "owner", fields: ["close", "amount"] } as const;
    act(() => result.current.save({ ...preferred, fields: [...preferred.fields] }));
    expect(result.current.appearance).toEqual(preferred);
    rerender({ pipeline: "other" });
    expect(result.current.appearance).toEqual(defaultDealBoardAppearance);
    scope.workspaceId = "workspace-b";
    rerender({ pipeline: "default" });
    expect(result.current.appearance).toEqual(defaultDealBoardAppearance);
    scope.workspaceId = "workspace-a";
    scope.userId = "rep-b";
    rerender({ pipeline: "default" });
    expect(result.current.appearance).toEqual(defaultDealBoardAppearance);
    scope.userId = "rep-a";
    rerender({ pipeline: "default" });
    expect(result.current.appearance).toEqual(preferred);
    const key = result.current.scope!;
    unmount();
    localStorage.setItem(key, JSON.stringify({ groupBy: "owner", fields: ["retired", "amount"] }));
    expect(renderHook(() => useDealBoardAppearance("default")).result.current.appearance).toEqual(
      defaultDealBoardAppearance
    );
  });
  it("preserves temporarily unavailable fields when a rep saves visible card settings", () => {
    const { result, unmount } = renderHook(() => useDealBoardAppearance("default"));
    act(() =>
      result.current.save({
        groupBy: "owner",
        fields: ["customer", "owner", "followUp", "amount"],
      })
    );
    act(() => result.current.saveFields(["close", "owner"], ["owner", "amount", "close"]));
    unmount();
    const restored = renderHook(() => useDealBoardAppearance("default"));
    expect(restored.result.current.appearance).toEqual({
      groupBy: "owner",
      fields: ["customer", "close", "followUp", "owner"],
    });
  });
});
