import { useRef } from "react";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { withWorkspace } from "@corely/web-shared/shared/workspaces/workspace-query-keys";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";

/** Query keys and access for segments, email permission, suppressions and batch email. */
export function useCrmAudience() {
  const { user } = useAuth();
  const { activeWorkspaceId } = useWorkspace();
  const permissions = useEffectivePermissions();
  const access = permissions.data?.permissions;
  const readContacts =
    hasPermission(access, "crm.deals.read") && hasPermission(access, "party.customers.read");
  return {
    permissions,
    readContacts,
    canCreateSegment: readContacts && hasPermission(access, "crm.deals.manage"),
    canManageAudience: hasPermission(access, "crm.audience.manage"),
    canBatch:
      readContacts &&
      hasPermission(access, "crm.mail.batch") &&
      hasPermission(access, "crm.mail.send"),
    key: (...parts: readonly unknown[]) =>
      withWorkspace(["crm-audience", user?.userId, ...parts], activeWorkspaceId),
  };
}

/**
 * One idempotency key per user intent, reused when the same intent is retried and replaced
 * once the intent changes or succeeds.
 */
export function useRequestKey() {
  const current = useRef<{ intent: string; key: string }>();
  return {
    get(intent: string) {
      if (current.current?.intent !== intent) {
        current.current = { intent, key: crypto.randomUUID() };
      }
      return current.current.key;
    },
    reset() {
      current.current = undefined;
    },
  };
}
