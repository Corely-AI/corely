import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { NOTIFICATION_BROADCAST_PERMISSION, type NotificationBroadcast } from "@corely/contracts";
import { getTenantAdminSession } from "@corely/web-shared/lib/tenant-admin-session";
import { notificationBroadcastsApi } from "@/lib/notification-broadcasts-api";
import { hasPermission, useEffectivePermissions } from "@/shared/lib/permissions";
import { workspacesApi } from "@/shared/workspaces/workspaces-api";
import { useWorkspace } from "@/shared/workspaces/workspace-provider";
import { broadcastListKey, notificationListKey, notificationUnreadCountKey } from "../api/queries";

const DELIVERY_REFRESH_MS = 3_000;
const LATE_DELIVERY_REFRESH_MS = 30_000;
const LATE_DELIVERY_AFTER_MS = 2 * 60_000;
const WORKSPACE_MEMBERS_KEY = "workspace-members";

/** A platform admin in a tenant session is not a workspace member, so the API rejects a send. */
export function useBroadcastAccess() {
  const access = useEffectivePermissions();
  return {
    ...access,
    canSend:
      hasPermission(access.data?.permissions, NOTIFICATION_BROADCAST_PERMISSION) &&
      !getTenantAdminSession(),
  };
}

/** Follows a new delivery closely. A late one may be retried or have failed, so check it rarely. */
export function deliveryRefreshInterval(
  items: Pick<NotificationBroadcast, "status" | "sentAt">[],
  now = Date.now()
): number | false {
  const sending = items.filter(({ status }) => status === "SENDING");
  if (sending.length === 0) {
    return false;
  }
  return sending.some(({ sentAt }) => now - Date.parse(sentAt) < LATE_DELIVERY_AFTER_MS)
    ? DELIVERY_REFRESH_MS
    : LATE_DELIVERY_REFRESH_MS;
}

export function useNotificationBroadcasts() {
  return useInfiniteQuery({
    queryKey: broadcastListKey(),
    initialPageParam: 1,
    queryFn: ({ pageParam }) => notificationBroadcastsApi.list(pageParam),
    getNextPageParam: ({ pageInfo }) => (pageInfo.hasNextPage ? pageInfo.page + 1 : undefined),
    select: ({ pages }) => [
      ...new Map(pages.flatMap(({ items }) => items).map((item) => [item.id, item])).values(),
    ],
    refetchInterval: ({ state }) =>
      deliveryRefreshInterval(state.data?.pages.flatMap(({ items }) => items) ?? []),
  });
}

export function useReviewBroadcast() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: notificationBroadcastsApi.review,
    // A rejected review can mean that the member list on screen is out of date.
    onError: () => void queryClient.invalidateQueries({ queryKey: [WORKSPACE_MEMBERS_KEY] }),
  });
}

export function useSendBroadcast() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: notificationBroadcastsApi.send,
    onSuccess: () =>
      Promise.all(
        [broadcastListKey(), notificationListKey(), notificationUnreadCountKey()].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey })
        )
      ),
  });
}

export function useActiveMembers() {
  const { activeWorkspaceId } = useWorkspace();
  return useQuery({
    queryKey: [WORKSPACE_MEMBERS_KEY, { workspaceId: activeWorkspaceId }],
    queryFn: () => workspacesApi.listMembers(activeWorkspaceId ?? ""),
    select: ({ members }) =>
      members
        .filter(({ status }) => status === "ACTIVE")
        .map(({ userId, name, email }) => ({
          id: userId,
          name: name || email || userId,
          email: email ?? "",
        })),
    enabled: !!activeWorkspaceId,
  });
}
