import React from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { DealDto } from "@corely/contracts";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { workspaceQueryKeys } from "@corely/web-shared/shared/workspaces/workspace-query-keys";
import { useDealBoard } from "./use-deal-board";

const api = vi.hoisted(() => ({
  listDeals: vi.fn(),
  getBoardTotals: vi.fn(),
  reorderDeal: vi.fn(),
}));
vi.mock("@corely/web-shared/lib/crm-api", () => ({ crmApi: api }));
vi.mock("@corely/web-shared/shared/workspaces/workspace-provider", () => ({
  useWorkspace: () => ({ activeWorkspaceId: "workspace-a" }),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

const first: DealDto = {
  id: "first",
  tenantId: "tenant",
  title: "First deal",
  partyId: "customer",
  stageId: "lead",
  version: 0,
  amountCents: null,
  currency: "EUR",
  expectedCloseDate: null,
  probability: null,
  status: "OPEN",
  ownerUserId: null,
  notes: null,
  tags: [],
  wonAt: null,
  lostAt: null,
  lostReason: null,
  createdAt: "2026-12-03T12:00:00Z",
  updatedAt: "2026-12-03T12:00:00Z",
};
const second = { ...first, id: "second", title: "Second deal" };
const other = { ...first, id: "other", title: "Other pipeline deal" };
const move = {
  dealId: first.id,
  stageId: "lead",
  beforeDealId: null,
  afterDealId: second.id,
  expectedVersion: 0,
  idempotencyKey: "move-first",
};

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    client,
    ...renderHook(({ pipelineId }) => useDealBoard(pipelineId), {
      initialProps: { pipelineId: "a" },
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    }),
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  api.listDeals.mockImplementation(({ pipelineId }: { pipelineId: string }) =>
    Promise.resolve({ deals: pipelineId === "a" ? [first, second] : [other] })
  );
  api.getBoardTotals.mockResolvedValue({ stages: [] });
});
afterEach(cleanup);

it("rolls back the original board after switching pipelines during a failed move", async () => {
  let rejectMove: (error: Error) => void = () => {};
  api.reorderDeal.mockReturnValue(new Promise<DealDto>((_, reject) => (rejectMove = reject)));
  const { client, result, rerender } = setup();
  await waitFor(() => expect(result.current.deals).toEqual([first, second]));

  act(() => result.current.move.mutate(move));
  await waitFor(() => expect(result.current.deals).toEqual([second, first]));
  rerender({ pipelineId: "b" });
  await waitFor(() => expect(result.current.deals).toEqual([other]));
  act(() => rejectMove(new Error("Move failed")));
  await waitFor(() => expect(result.current.move.isError).toBe(true));

  const originalKey = workspaceQueryKeys.deals.list(
    { pipelineId: "a", board: true },
    "workspace-a"
  );
  expect(client.getQueryData(originalKey)).toMatchObject({ pages: [{ deals: [first, second] }] });
  expect(result.current.deals).toEqual([other]);
});

it("updates the version from the move response while waiting for the board refetch", async () => {
  const saved = { ...first, version: 1 };
  api.reorderDeal.mockResolvedValue(saved);
  const { result } = setup();
  await waitFor(() => expect(result.current.deals).toEqual([first, second]));
  let finishRefetch: (data: { deals: DealDto[] }) => void = () => {};
  api.listDeals.mockReturnValue(
    new Promise<{ deals: DealDto[] }>((resolve) => (finishRefetch = resolve))
  );

  act(() => result.current.move.mutate(move));
  await waitFor(() => expect(api.listDeals).toHaveBeenCalledTimes(2));
  expect(result.current.deals).toEqual([second, saved]);
  expect(result.current.move.isPending).toBe(true);

  act(() => finishRefetch({ deals: [second, saved] }));
  await waitFor(() => expect(result.current.move.isSuccess).toBe(true));
});
