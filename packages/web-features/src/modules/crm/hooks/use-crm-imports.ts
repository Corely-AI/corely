import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { withWorkspace } from "@corely/web-shared/shared/workspaces/workspace-query-keys";
import { useEffectivePermissions, hasPermission } from "@corely/web-shared/shared/lib/permissions";
import { CrmImportDestinationSchema, type CrmImportDestination } from "@corely/contracts";
export function useCrmImports() {
  const { user } = useAuth();
  const { activeWorkspaceId } = useWorkspace();
  const permissions = useEffectivePermissions();
  const read =
    hasPermission(permissions.data?.permissions, "crm.imports.manage") &&
    hasPermission(permissions.data?.permissions, "crm.deals.read");
  const destinations = CrmImportDestinationSchema.options.filter((destination) => {
    if (!read || !hasPermission(permissions.data?.permissions, "crm.deals.manage")) {
      return false;
    }
    if (
      destination !== "LEADS" &&
      !hasPermission(permissions.data?.permissions, "party.customers.read")
    ) {
      return false;
    }
    return (
      !["PEOPLE", "COMPANIES"].includes(destination) ||
      hasPermission(permissions.data?.permissions, "party.customers.manage")
    );
  });
  return {
    permissions,
    read,
    destinations,
    key: (...parts: readonly unknown[]) =>
      withWorkspace(["crm-imports", user?.userId, ...parts], activeWorkspaceId),
  };
}
export const importDestinationRoute = (destination: CrmImportDestination, id: string) =>
  "/crm/" +
  { PEOPLE: "contacts", COMPANIES: "companies", LEADS: "leads", DEALS: "deals" }[destination] +
  "/" +
  encodeURIComponent(id);
