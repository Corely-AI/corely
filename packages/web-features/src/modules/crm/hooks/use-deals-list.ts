import { useQuery } from "@tanstack/react-query";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import type { DealDto, ListDealsInput } from "@corely/contracts";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { workspaceQueryKeys } from "@corely/web-shared/shared/workspaces/workspace-query-keys";

export type DealsListParams = Omit<ListDealsInput, "limit" | "status"> & {
  status?: string;
  pageSize?: number;
};

export const dealsListQueryKey = (params?: DealsListParams, workspaceId?: string | null) =>
  workspaceQueryKeys.deals.list(params, workspaceId);

export function useDealsList(params?: DealsListParams, enabled = true) {
  const { activeWorkspaceId } = useWorkspace();
  return useQuery<{ deals: DealDto[]; nextCursor?: string }>({
    queryKey: dealsListQueryKey(params, activeWorkspaceId),
    enabled,
    meta: { persist: false },
    queryFn: () =>
      crmApi.listDeals({
        ...params,
        pipelineId: params?.pipelineId,
        partyId: params?.partyId,
        stageId: params?.stageId,
        status: params?.status,
        ownerUserId: params?.ownerUserId,
        pageSize: params?.pageSize ?? 100,
      }),
  });
}
