import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { notificationBroadcastsApi } from "@/lib/notification-broadcasts-api";
import { workspacesApi } from "@/shared/workspaces/workspaces-api";
import { useWorkspace } from "@/shared/workspaces/workspace-provider";
import { broadcastListKey, notificationListKey, notificationUnreadCountKey } from "../api/queries";

const DELIVERY_REFRESH_MS = 3_000;
const WORKSPACE_MEMBERS_KEY = "workspace-members";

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
      state.data?.pages.some(({ items }) => items.some(({ status }) => status === "SENDING"))
        ? DELIVERY_REFRESH_MS
        : false,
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
