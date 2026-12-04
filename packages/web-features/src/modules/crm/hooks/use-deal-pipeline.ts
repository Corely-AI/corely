import { useQuery } from "@tanstack/react-query";
import { DEFAULT_DEAL_PIPELINE_ID } from "@corely/contracts";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { withWorkspace } from "@corely/web-shared/shared/workspaces/workspace-query-keys";

export const dealPipelineQueryKey = (workspaceId: string | null | undefined) =>
  withWorkspace(["crm", "deal-pipeline"], workspaceId);

export const dealPipelinesQueryKey = (workspaceId: string | null | undefined) =>
  withWorkspace(["crm", "deal-pipelines"], workspaceId);

export function useDealPipeline(pipelineId = DEFAULT_DEAL_PIPELINE_ID) {
  const { activeWorkspaceId } = useWorkspace();
  return useQuery({
    queryKey: [...dealPipelineQueryKey(activeWorkspaceId), pipelineId],
    queryFn: () => crmApi.getNamedDealPipeline(pipelineId),
    meta: { persist: false },
  });
}

export function useDealPipelines() {
  const { activeWorkspaceId } = useWorkspace();
  return useQuery({
    queryKey: dealPipelinesQueryKey(activeWorkspaceId),
    queryFn: crmApi.listDealPipelines,
    meta: { persist: false },
  });
}
