import { useQuery } from "@tanstack/react-query";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { withWorkspace } from "@corely/web-shared/shared/workspaces/workspace-query-keys";

export function useDealPipeline() {
  const { activeWorkspaceId } = useWorkspace();
  return useQuery({
    queryKey: withWorkspace(["crm", "deal-pipeline"], activeWorkspaceId),
    queryFn: crmApi.getDealPipeline,
    meta: { persist: false },
  });
}
