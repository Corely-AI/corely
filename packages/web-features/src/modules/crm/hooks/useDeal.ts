import {
  useInfiniteQuery,
  type InfiniteData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import { normalizeError } from "@corely/api-client";
import {
  type DealDto,
  type TimelineItem,
  type CrmTimelineFilter,
  type CreateActivityInput,
  type GetDealAiInsightsOutput,
  type GetDealAiRecommendationsOutput,
  type GetCrmAiSettingsOutput,
  type UpdateCrmAiSettingsInput,
  type UpdateCrmAiSettingsOutput,
} from "@corely/contracts";
import { workspaceQueryKeys } from "@corely/web-shared/shared/workspaces/workspace-query-keys";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { useDealPipeline } from "./use-deal-pipeline";

export const dealQueryKeys = {
  list: ["deals"] as const,
  detail: (id: string) => ["deal", id] as const,
  timeline: (id: string) => ["deal", id, "timeline"] as const,
  aiInsights: (id: string) => ["deals", id, "ai", "insights"] as const,
  aiRecommendations: (id: string) => ["deals", id, "ai", "recommendations"] as const,
  aiSettings: ["crm", "ai", "settings"] as const,
};

export const useDeal = (id: string | undefined) => {
  return useQuery({
    queryKey: id ? dealQueryKeys.detail(id) : ["deal", "missing"],
    queryFn: () => {
      if (!id) {
        throw new Error("Deal id is required");
      }
      return crmApi.getDeal(id);
    },
    enabled: !!id,
  });
};

export type TimelineFilter = CrmTimelineFilter;

export const useDealTimeline = (
  id: string | undefined,
  filter: TimelineFilter = "ALL",
  enabled = true
) => {
  return useInfiniteQuery({
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    meta: { persist: false },
    queryKey: id
      ? [...dealQueryKeys.timeline(id), filter]
      : ["deal", "timeline", "missing", filter],
    queryFn: ({ pageParam }) => {
      if (!id) {
        throw new Error("Deal id is required for timeline");
      }
      return crmApi.getTimeline("deal", id, {
        cursor: typeof pageParam === "string" ? pageParam : undefined,
        filter,
      });
    },
    enabled: !!id && enabled,
    select: (pages: InfiniteData<{ items: TimelineItem[]; nextCursor?: string }>) => {
      const data = { items: pages.pages.flatMap((page) => page.items) };
      if (filter === "ALL") {
        return data;
      }
      if (filter === "STAGE") {
        return {
          ...data,
          items: data.items.filter((item) => item.type === "STAGE_TRANSITION"),
        };
      }
      return {
        ...data,
        items: data.items.filter((item) => {
          if (filter === "COMMUNICATION") {
            return (
              item.type === "MESSAGE" ||
              (item.type === "ACTIVITY" && item.metadata?.activityType === "COMMUNICATION")
            );
          }
          return item.type === "ACTIVITY" && item.metadata?.activityType === filter;
        }),
      };
    },
  });
};

const invalidateDeal = (
  queryClient: ReturnType<typeof useQueryClient>,
  dealId: string,
  workspaceDealsKey: QueryKey = workspaceQueryKeys.deals.all()
) => {
  void queryClient.invalidateQueries({ queryKey: dealQueryKeys.detail(dealId) });
  void queryClient.invalidateQueries({ queryKey: dealQueryKeys.timeline(dealId) });
  void queryClient.invalidateQueries({ queryKey: dealQueryKeys.aiInsights(dealId) });
  void queryClient.invalidateQueries({ queryKey: dealQueryKeys.aiRecommendations(dealId) });
  void queryClient.invalidateQueries({ queryKey: dealQueryKeys.list });
  void queryClient.invalidateQueries({ queryKey: workspaceDealsKey });
  void queryClient.invalidateQueries({ queryKey: ["activities"] });
};

export const useCrmAiSettings = () => {
  return useQuery<GetCrmAiSettingsOutput>({
    queryKey: dealQueryKeys.aiSettings,
    queryFn: () => crmApi.getCrmAiSettings(),
    retry: false,
  });
};

export function useCompleteCrmActivity() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => crmApi.completeActivity(id),
    onSuccess: async (activity) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["activities"] }),
        queryClient.invalidateQueries({ queryKey: ["crm", "dashboard", "activities"] }),
        ...(activity.dealId
          ? [queryClient.invalidateQueries({ queryKey: dealQueryKeys.timeline(activity.dealId) })]
          : []),
      ]);
    },
    onError: () => toast.error(t("common.error")),
  });
}

export const useUpdateCrmAiSettings = () => {
  const queryClient = useQueryClient();
  return useMutation<UpdateCrmAiSettingsOutput, Error, UpdateCrmAiSettingsInput>({
    mutationFn: (input) => crmApi.updateCrmAiSettings(input),
    onSuccess: (data) => {
      queryClient.setQueryData(dealQueryKeys.aiSettings, data);
    },
  });
};

export const useDealAiInsights = (id: string | undefined, enabled = true) => {
  return useQuery<GetDealAiInsightsOutput>({
    queryKey: id ? dealQueryKeys.aiInsights(id) : ["deal", "ai", "insights", "missing"],
    queryFn: () => {
      if (!id) {
        throw new Error("Deal id is required");
      }
      return crmApi.getDealAiInsights(id);
    },
    enabled: Boolean(id) && enabled,
    retry: false,
  });
};

export const useDealAiRecommendations = (id: string | undefined, enabled = true) => {
  return useQuery<GetDealAiRecommendationsOutput>({
    queryKey: id
      ? dealQueryKeys.aiRecommendations(id)
      : ["deal", "ai", "recommendations", "missing"],
    queryFn: () => {
      if (!id) {
        throw new Error("Deal id is required");
      }
      return crmApi.getDealAiRecommendations(id);
    },
    enabled: Boolean(id) && enabled,
    retry: false,
  });
};

export const useUpdateDeal = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ dealId, patch }: { dealId: string; patch: Partial<DealDto> }) =>
      crmApi.updateDeal(dealId, patch),
    onMutate: async ({ dealId, patch }) => {
      await queryClient.cancelQueries({ queryKey: dealQueryKeys.detail(dealId) });
      const previous = queryClient.getQueryData<DealDto>(dealQueryKeys.detail(dealId));
      if (previous) {
        queryClient.setQueryData<DealDto>(dealQueryKeys.detail(dealId), {
          ...previous,
          ...patch,
        });
      }
      return { previous };
    },
    onError: (_error, { dealId }, context) => {
      if (context?.previous) {
        queryClient.setQueryData(dealQueryKeys.detail(dealId), context.previous);
      }
      toast.error("Failed to update deal");
    },
    onSuccess: (deal) => {
      queryClient.setQueryData(dealQueryKeys.detail(deal.id), deal);
      invalidateDeal(queryClient, deal.id);
      toast.success("Deal updated");
    },
  });
};

export const useChangeDealStage = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      dealId,
      stageId,
      expectedVersion,
    }: {
      dealId: string;
      stageId: string;
      expectedVersion?: number;
    }) => crmApi.moveDealStage(dealId, stageId, expectedVersion),
    onSuccess: (deal) => {
      queryClient.setQueryData(dealQueryKeys.detail(deal.id), deal);
      invalidateDeal(queryClient, deal.id);
      toast.success("Stage updated");
    },
    onError: (error, { dealId }) => {
      invalidateDeal(queryClient, dealId);
      toast.error(normalizeError(error).detail || "Failed to change stage");
    },
  });
};

export const useMarkDealWon = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ dealId, expectedVersion }: { dealId: string; expectedVersion?: number }) =>
      crmApi.markDealWon(dealId, undefined, expectedVersion),
    onMutate: () => ({ workspaceDealsKey: workspaceQueryKeys.deals.all() }),
    onSuccess: (deal, _input, context) => {
      queryClient.setQueryData(dealQueryKeys.detail(deal.id), deal);
      invalidateDeal(queryClient, deal.id, context.workspaceDealsKey);
      toast.success("Deal marked won");
    },
    onError: (error, { dealId }, context) => {
      invalidateDeal(queryClient, dealId, context?.workspaceDealsKey);
      const normalized = normalizeError(error);
      toast.error(normalized.detail || "Failed to mark deal as won");
    },
  });
};

export const useMarkDealLost = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      dealId,
      reason,
      expectedVersion,
    }: {
      dealId: string;
      reason?: string;
      expectedVersion?: number;
    }) => crmApi.markDealLost(dealId, reason, undefined, expectedVersion),
    onMutate: () => ({ workspaceDealsKey: workspaceQueryKeys.deals.all() }),
    onSuccess: (deal, _input, context) => {
      queryClient.setQueryData(dealQueryKeys.detail(deal.id), deal);
      invalidateDeal(queryClient, deal.id, context.workspaceDealsKey);
      toast.success("Deal marked lost");
    },
    onError: (error, { dealId }, context) => {
      invalidateDeal(queryClient, dealId, context?.workspaceDealsKey);
      const normalized = normalizeError(error);
      toast.error(normalized.detail || "Failed to mark deal as lost");
    },
  });
};

export const useAddDealActivity = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      dealId,
      payload,
    }: {
      dealId: string;
      payload: Omit<CreateActivityInput, "dealId">;
    }) =>
      crmApi.createActivity({
        ...payload,
        dealId,
      }),
    onSuccess: (_activity, { dealId }) => {
      invalidateDeal(queryClient, dealId);
      toast.success("Activity added");
    },
    onError: () => toast.error("Failed to add activity"),
  });
};

export const usePipelineStages = (pipelineId?: string) => {
  const { data } = useDealPipeline(pipelineId);
  return (data?.stages ?? []).map((stage) => ({
    id: stage.id,
    name: stage.name,
    isClosed: stage.isClosedStage || !!stage.isRetired,
  }));
};
