import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from "@tanstack/react-query";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { normalizeError } from "@corely/api-client";
import type { DealDto, ReorderDeal } from "@corely/contracts";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { workspaceQueryKeys } from "@corely/web-shared/shared/workspaces/workspace-query-keys";

type BoardPage = { deals: DealDto[]; nextCursor?: string };

export function useDealBoard(pipelineId: string) {
  const { activeWorkspaceId } = useWorkspace();
  const client = useQueryClient();
  const { t } = useTranslation();
  const key = workspaceQueryKeys.deals.list({ pipelineId, board: true }, activeWorkspaceId);
  const totalsKey = [...key, "totals"];
  const query = useInfiniteQuery({
    queryKey: key,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      crmApi.listDeals({ pipelineId, boardOrder: true, pageSize: 100, cursor: pageParam }),
    getNextPageParam: (last) => last.nextCursor,
    meta: { persist: false },
  });
  const totals = useQuery({
    queryKey: totalsKey,
    queryFn: () => crmApi.getBoardTotals(pipelineId),
    meta: { persist: false },
  });
  const move = useMutation({
    mutationFn: ({ dealId, ...input }: ReorderDeal & { dealId: string }) =>
      crmApi.reorderDeal(dealId, input),
    onMutate: async ({ dealId, stageId, beforeDealId }) => {
      await client.cancelQueries({ queryKey: key, exact: true });
      const previous = client.getQueryData<InfiniteData<BoardPage>>(key);
      if (previous) {
        const all = previous.pages.flatMap((page) => page.deals);
        const deal = all.find((item) => item.id === dealId);
        if (deal) {
          const reordered = all.filter((item) => item.id !== dealId);
          const before = reordered.findIndex((item) => item.id === beforeDealId);
          reordered.splice(before < 0 ? reordered.length : before, 0, { ...deal, stageId });
          client.setQueryData<InfiniteData<BoardPage>>(key, {
            ...previous,
            pages: previous.pages.map((page, index) => ({
              ...page,
              deals: reordered.slice(index * 100, (index + 1) * 100),
            })),
          });
        }
      }
      return { previous };
    },
    onError: (error, _input, context) => {
      if (context?.previous) {
        client.setQueryData(key, context.previous);
      }
      toast.error(normalizeError(error).detail || t("crm.deals.updateFailed"));
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: workspaceQueryKeys.deals.all(activeWorkspaceId) });
      void client.invalidateQueries({ queryKey: ["deal"] });
    },
  });
  return { query, totals, move, deals: query.data?.pages.flatMap((page) => page.deals) ?? [] };
}
