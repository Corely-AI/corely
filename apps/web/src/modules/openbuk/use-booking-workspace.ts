import { useQuery } from "@tanstack/react-query";
import type { OpenBukStudioResponse } from "@corely/contracts";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { getOperationalLinks } from "./modules/studio/operational-navigation";
import { readOperationalPackage } from "./modules/studio/operational-package-client";

export const bookingWorkspaceQueryKey = ["booking-workspace"] as const;

export function useBookingWorkspace(enabled = true) {
  const { activeWorkspace } = useWorkspace();
  const { user } = useAuth();

  return useQuery({
    queryKey: [
      ...bookingWorkspaceQueryKey,
      user?.userId,
      user?.activeTenantId,
      activeWorkspace?.id,
      activeWorkspace?.publicEnabled,
      activeWorkspace?.publicModules?.booking,
    ],
    enabled: enabled && !!activeWorkspace,
    queryFn: async ({ signal }) => {
      if (!activeWorkspace) {
        throw new Error("Select a workspace");
      }
      const workspaceId = activeWorkspace.id;
      const { configuration, isWorkspaceAdmin } = await readOperationalPackage(
        apiClient,
        workspaceId,
        signal
      );
      const links = getOperationalLinks(configuration, "/openbuk");
      const canSetUpStudio = isWorkspaceAdmin && links.some(({ id }) => id === "schedule");
      const published =
        canSetUpStudio && activeWorkspace.publicEnabled && activeWorkspace.publicModules?.booking
          ? await apiClient.request<OpenBukStudioResponse>(
              "/openbuk/studio",
              { headers: { "X-Workspace-Id": workspaceId } },
              { workspaceScope: "none", signal }
            )
          : null;
      return {
        links,
        canSetUpStudio,
        hasPublishedStudio: !!published?.studio && published.canManage,
      };
    },
  });
}
