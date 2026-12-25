import { useEffect, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import type { DealBoardSignal, DealDto } from "@corely/contracts";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { workspacesApi } from "@corely/web-shared/shared/workspaces/workspaces-api";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";

const REFRESH_MS = 30_000;

export function useDealBoardSignals(pipelineId: string, pages: { deals: DealDto[] }[]) {
  const { user } = useAuth();
  const { activeWorkspaceId } = useWorkspace();
  const { data: access } = useEffectivePermissions();
  const canReadParties = hasPermission(access?.permissions, "party.customers.read");
  const canReadActivities = hasPermission(access?.permissions, "crm.activities.read");
  const scope = [user?.userId, activeWorkspaceId];
  const enabled = !!user?.userId && !!activeWorkspaceId && (canReadParties || canReadActivities);
  const populatedPages = pages.filter(({ deals }) => deals.length > 0);
  const queries = useQueries({
    queries: populatedPages.map(({ deals }) => {
      const dealIds = deals.map(({ id }) => id).sort();
      return {
        queryKey: [
          "activities",
          "deal-board-signals",
          ...scope,
          pipelineId,
          canReadParties,
          canReadActivities,
          dealIds,
        ],
        queryFn: () => crmApi.getDealBoardSignals({ pipelineId, dealIds }),
        enabled,
        refetchInterval: REFRESH_MS,
        meta: { persist: false },
      };
    }),
  });
  const members = useQuery({
    queryKey: ["crm", "deal-board-owners", ...scope],
    queryFn: () => workspacesApi.listMembers(activeWorkspaceId ?? ""),
    enabled: !!user?.userId && !!activeWorkspaceId,
    retry: false,
    meta: { persist: false },
  });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, []);

  const signals = new Map<string, DealBoardSignal>();
  const pending = new Set<string>();
  if (enabled) {
    for (const [index, query] of queries.entries()) {
      if (query.isPending) {
        for (const deal of populatedPages[index].deals) {
          pending.add(deal.id);
        }
      }
      if (!query.isError) {
        for (const signal of query.data?.items ?? []) {
          signals.set(signal.dealId, signal);
        }
      }
    }
  }
  const ownerNames = new Map(
    (members.isError ? [] : (members.data?.members ?? [])).flatMap(({ userId, name }) =>
      name ? [[userId, name] as const] : []
    )
  );
  return { signals, pending, ownerNames, now, canReadParties, canReadActivities };
}
