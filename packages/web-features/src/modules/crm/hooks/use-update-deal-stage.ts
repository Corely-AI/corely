import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import type { DealDto } from "@corely/contracts";
import { normalizeError } from "@corely/api-client";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { dealsListQueryKey, type DealsListParams } from "./use-deals-list";
import { dealQueryKeys } from "./useDeal";

type UpdateDealStageVars = {
  dealId: string;
  newStageId: string;
  expectedVersion?: number;
  /** Pass the same params used in useDealsList so we can optimistically update the cache. */
  listParams?: DealsListParams;
};

type MutationContext = {
  listKey: ReturnType<typeof dealsListQueryKey>;
  previousList: { deals: DealDto[]; nextCursor?: string } | undefined;
};

export function useUpdateDealStage() {
  const queryClient = useQueryClient();
  const { activeWorkspaceId } = useWorkspace();

  return useMutation<DealDto, Error, UpdateDealStageVars, MutationContext>({
    mutationFn: ({ dealId, newStageId, expectedVersion }) =>
      crmApi.moveDealStage(dealId, newStageId, expectedVersion),

    onMutate: async ({ dealId, newStageId, listParams }) => {
      const listKey = dealsListQueryKey(listParams, activeWorkspaceId);

      // Cancel outgoing refetches so they don't overwrite optimistic update
      await queryClient.cancelQueries({ queryKey: listKey });

      // Snapshot previous value
      const previousList = queryClient.getQueryData<{
        deals: DealDto[];
        nextCursor?: string;
      }>(listKey);

      // Optimistically update the list cache
      if (previousList) {
        queryClient.setQueryData<{ deals: DealDto[]; nextCursor?: string }>(listKey, {
          ...previousList,
          deals: previousList.deals.map((d) =>
            d.id === dealId ? { ...d, stageId: newStageId } : d
          ),
        });
      }

      return { previousList, listKey };
    },

    onError: (error, { dealId }, context) => {
      // Roll back optimistic update
      if (context?.previousList !== undefined) {
        queryClient.setQueryData(context.listKey, context.previousList);
      }
      toast.error(normalizeError(error).detail || "Failed to move deal. Changes reverted.");
      void queryClient.invalidateQueries({ queryKey: dealQueryKeys.detail(dealId) });
    },

    onSettled: (_data, _error, { dealId, listParams }, context) => {
      const listKey = context?.listKey ?? dealsListQueryKey(listParams, activeWorkspaceId);
      void queryClient.invalidateQueries({ queryKey: listKey });
      void queryClient.invalidateQueries({ queryKey: dealQueryKeys.detail(dealId) });
    },
  });
}
