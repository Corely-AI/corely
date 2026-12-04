import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { dealsListQueryKey } from "./use-deals-list";
import { useUpdateDealStage } from "./use-update-deal-stage";

let workspace = "first";
vi.mock("@corely/web-shared/shared/workspaces/workspace-provider", () => ({
  useWorkspace: () => ({ activeWorkspaceId: workspace }),
}));
vi.mock("@corely/web-shared/lib/crm-api", () => ({ crmApi: { moveDealStage: vi.fn() } }));

it("rolls back and invalidates the original workspace after switching during a move", async () => {
  const client = new QueryClient();
  const first = dealsListQueryKey(undefined, "first");
  const second = dealsListQueryKey(undefined, "second");
  const original = { deals: [{ id: "deal", stageId: "lead" }] };
  const unrelated = { deals: [] };
  client.setQueryData(first, original);
  client.setQueryData(second, unrelated);
  let rejectMove: (err: Error) => void;
  vi.mocked(crmApi.moveDealStage).mockImplementation(
    () =>
      new Promise((_, reject) => {
        rejectMove = reject;
      })
  );
  const { result, rerender } = renderHook(useUpdateDealStage, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  act(() => result.current.mutate({ dealId: "deal", newStageId: "offer" }));
  await waitFor(() =>
    expect(client.getQueryData(first)).toEqual({ deals: [{ id: "deal", stageId: "offer" }] })
  );
  workspace = "second";
  rerender();
  act(() => rejectMove(new Error("conflict")));
  await waitFor(() => expect(result.current.isError).toBe(true));
  expect(client.getQueryData(first)).toEqual(original);
  expect(client.getQueryState(first)?.isInvalidated).toBe(true);
  expect(client.getQueryData(second)).toEqual(unrelated);
  expect(client.getQueryState(second)?.isInvalidated).toBe(false);
});
