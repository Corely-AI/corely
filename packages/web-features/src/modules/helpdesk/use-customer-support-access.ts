import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import {
  createCustomerSupportClient,
  customerSupportKeys,
  privateCustomerQuery,
} from "./customer-support-client";

export function useCustomerSupportAccess(enabled = true) {
  const { activeWorkspaceId } = useWorkspace();
  const { user } = useAuth();
  const scope = JSON.stringify([user?.userId, user?.activeTenantId, activeWorkspaceId]);
  const client = useMemo(
    () => createCustomerSupportClient(apiClient, activeWorkspaceId ?? undefined),
    [activeWorkspaceId]
  );
  const access = useQuery({
    ...privateCustomerQuery,
    queryKey: customerSupportKeys.access(scope),
    queryFn: ({ signal }) => client.access(signal),
    enabled: enabled && Boolean(activeWorkspaceId && user?.userId),
  });
  return { access, client, scope };
}
