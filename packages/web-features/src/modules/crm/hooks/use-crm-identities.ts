import { useQueryClient } from "@tanstack/react-query";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { withWorkspace } from "@corely/web-shared/shared/workspaces/workspace-query-keys";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";

export function useCrmIdentityContext() {
  const { activeWorkspaceId } = useWorkspace();
  const client = useQueryClient();
  const { data: access } = useEffectivePermissions();
  return {
    key: (...parts: readonly unknown[]) =>
      withWorkspace(["crm-identities", ...parts], activeWorkspaceId),
    canMerge:
      hasPermission(access?.permissions, "party.identities.merge") &&
      hasPermission(access?.permissions, "crm.deals.manage") &&
      hasPermission(access?.permissions, "party.customers.read") &&
      hasPermission(access?.permissions, "party.customers.manage"),
    canManage:
      hasPermission(access?.permissions, "crm.deals.manage") &&
      hasPermission(access?.permissions, "party.customers.manage"),
    invalidate: () => client.invalidateQueries(),
  };
}
