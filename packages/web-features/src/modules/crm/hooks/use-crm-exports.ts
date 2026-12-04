import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { withWorkspace } from "@corely/web-shared/shared/workspaces/workspace-query-keys";
import { useEffectivePermissions, hasPermission } from "@corely/web-shared/shared/lib/permissions";
import { CrmRecordKindSchema } from "@corely/contracts";
export function useCrmExports() {
  const { user } = useAuth();
  const { activeWorkspaceId } = useWorkspace();
  const permissions = useEffectivePermissions();
  const read =
    hasPermission(permissions.data?.permissions, "crm.exports.manage") &&
    hasPermission(permissions.data?.permissions, "crm.deals.read");
  const objects = CrmRecordKindSchema.options.filter(
    (object) =>
      read &&
      (!["PEOPLE", "COMPANIES"].includes(object) ||
        hasPermission(permissions.data?.permissions, "party.customers.read"))
  );
  return {
    permissions,
    read,
    objects,
    key: (...parts: readonly unknown[]) =>
      withWorkspace(["crm-exports", user?.userId, ...parts], activeWorkspaceId),
  };
}
