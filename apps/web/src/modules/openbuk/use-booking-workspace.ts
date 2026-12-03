import { HttpError } from "@corely/api-client";
import { useQuery } from "@tanstack/react-query";
import type { OpenBukStudioResponse, WorkspaceDto } from "@corely/contracts";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { getOperationalLinks } from "./modules/studio/operational-navigation";
import { readOperationalPackage } from "./modules/studio/operational-package-client";

export const bookingWorkspaceQueryKey = ["booking-workspace"] as const;

export function hasPublicBooking(workspace: WorkspaceDto | null) {
  return workspace?.publicEnabled === true && workspace.publicModules?.booking === true;
}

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
    retry: false,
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
      if (!canSetUpStudio || !hasPublicBooking(activeWorkspace)) {
        return { links, canSetUpStudio, hasPublishedStudio: false };
      }

      try {
        const { studio, canManage } = await apiClient.request<OpenBukStudioResponse>(
          "/openbuk/studio",
          { headers: { "X-Workspace-Id": workspaceId } },
          { workspaceScope: "none", signal }
        );
        if (canManage) {
          return { links, canSetUpStudio: true, hasPublishedStudio: !!studio };
        }
      } catch (error) {
        if (!(error instanceof HttpError) || error.status !== 403) {
          throw error;
        }
      }

      return {
        links: links.filter(({ id }) => id !== "schedule"),
        canSetUpStudio: false,
        hasPublishedStudio: false,
      };
    },
  });
}
