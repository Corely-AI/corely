import React, { type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { setActiveWorkspaceId } from "@corely/web-shared/shared/workspaces/workspace-store";
import { workspaceQueryKeys } from "@corely/web-shared/shared/workspaces/workspace-query-keys";
import { afterEach, expect, it, vi } from "vitest";
import { useMarkDealLost, useMarkDealWon } from "./useDeal";

const { markOutcome } = vi.hoisted(() => ({ markOutcome: vi.fn() }));
vi.mock("@corely/web-shared/lib/crm-api", () => ({
  crmApi: { markDealWon: markOutcome, markDealLost: markOutcome },
}));

afterEach(() => {
  setActiveWorkspaceId(null);
  markOutcome.mockReset();
});

it.each([
  ["won", useMarkDealWon],
  ["lost", useMarkDealLost],
] as const)(
  "refreshes the original workspace when marking a deal %s",
  async (_outcome, useOutcome) => {
    let settle!: () => void;
    markOutcome.mockReturnValue(
      new Promise((resolve) => {
        settle = () => resolve({ id: "deal" });
      })
    );
    setActiveWorkspaceId("initial-workspace");
    const originKey = workspaceQueryKeys.deals.list({}, "initial-workspace");
    const otherKey = workspaceQueryKeys.deals.list({}, "other-workspace");
    const client = new QueryClient();
    client.setQueryData(originKey, []);
    client.setQueryData(otherKey, []);
    const { result } = renderHook(useOutcome, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });

    act(() => result.current.mutate({ dealId: "deal", expectedVersion: 1 }));
    await waitFor(() => expect(markOutcome).toHaveBeenCalledOnce());
    setActiveWorkspaceId("other-workspace");
    await act(async () => settle());

    expect(client.getQueryState(originKey)?.isInvalidated).toBe(true);
    expect(client.getQueryState(otherKey)?.isInvalidated).toBe(false);
  }
);
