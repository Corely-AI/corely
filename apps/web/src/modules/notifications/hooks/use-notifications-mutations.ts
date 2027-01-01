import {
  useMutation,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";
import type { ListNotificationsResponse, NotificationListItem } from "@corely/contracts";
import { notificationsApi } from "@/lib/notifications-api";
import { notificationListKey, notificationUnreadCountKey } from "../api/queries";

const readMutationKey = ["notifications", "read"];

function updateCachedItems(
  queryClient: QueryClient,
  update: (item: NotificationListItem) => NotificationListItem
) {
  queryClient.setQueriesData<InfiniteData<ListNotificationsResponse>>(
    { queryKey: notificationListKey() },
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) => ({ ...page, items: page.items.map(update) })),
      }
  );
}

/**
 * Marks one cached notification read, or all of them without an id. The returned undo reverts only
 * this change, so other changes made in the meantime are kept.
 */
async function markCachedRead(queryClient: QueryClient, id?: string) {
  await Promise.all([
    queryClient.cancelQueries({ queryKey: notificationListKey() }),
    queryClient.cancelQueries({ queryKey: notificationUnreadCountKey() }),
  ]);
  const readAt = new Date().toISOString();
  const changed = new Set<string>();
  updateCachedItems(queryClient, (item) => {
    if (item.readAt || (id && item.id !== id)) {
      return item;
    }
    changed.add(item.id);
    return { ...item, readAt };
  });
  const before = queryClient.getQueryData<number>(notificationUnreadCountKey()) ?? 0;
  const after = id ? Math.max(0, before - changed.size) : 0;
  queryClient.setQueryData<number>(notificationUnreadCountKey(), (count) => count && after);

  return () => {
    updateCachedItems(queryClient, (item) =>
      changed.has(item.id) && item.readAt === readAt ? { ...item, readAt: null } : item
    );
    queryClient.setQueryData<number>(notificationUnreadCountKey(), (count) =>
      count === undefined ? undefined : count + before - after
    );
  };
}

/** The server owns read state. Reconcile after the last of several quick changes. */
function reconcile(queryClient: QueryClient) {
  if (queryClient.isMutating({ mutationKey: readMutationKey }) > 1) {
    return;
  }
  void queryClient.invalidateQueries({ queryKey: notificationUnreadCountKey() });
  void queryClient.invalidateQueries({ queryKey: notificationListKey() });
}

export function useMarkNotificationRead() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: readMutationKey,
    mutationFn: (id: string) => notificationsApi.markRead(id),
    onMutate: (id) => markCachedRead(queryClient, id),
    onError: (_error, _id, undo) => undo?.(),
    onSettled: () => reconcile(queryClient),
  });
}

export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: readMutationKey,
    mutationFn: () => notificationsApi.markAllRead(),
    onMutate: () => markCachedRead(queryClient),
    onError: (_error, _variables, undo) => undo?.(),
    onSettled: () => reconcile(queryClient),
  });
}
