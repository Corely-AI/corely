import {
  useMutation,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query";
import type { ListNotificationsResponse } from "@corely/contracts";
import { notificationsApi } from "@/lib/notifications-api";
import { notificationListKey, notificationUnreadCountKey } from "../api/queries";

const readMutationKey = ["notifications", "read"];

/** Marks cached rows read and returns how many changed. Without an id it marks all of them. */
async function markCachedRead(queryClient: QueryClient, id?: string) {
  await Promise.all([
    queryClient.cancelQueries({ queryKey: notificationListKey() }),
    queryClient.cancelQueries({ queryKey: notificationUnreadCountKey() }),
  ]);
  const readAt = new Date().toISOString();
  const changed = new Set<string>();
  queryClient.setQueriesData<InfiniteData<ListNotificationsResponse>>(
    { queryKey: notificationListKey() },
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) => ({
          ...page,
          items: page.items.map((item) => {
            if (item.readAt || (id && item.id !== id)) {
              return item;
            }
            changed.add(item.id);
            return { ...item, readAt };
          }),
        })),
      }
  );
  return changed.size;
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
    onMutate: async (id) => {
      const changed = await markCachedRead(queryClient, id);
      queryClient.setQueryData<number>(
        notificationUnreadCountKey(),
        (count) => count && Math.max(0, count - changed)
      );
    },
    onSettled: () => reconcile(queryClient),
  });
}

export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: readMutationKey,
    mutationFn: () => notificationsApi.markAllRead(),
    onMutate: async () => {
      await markCachedRead(queryClient);
      queryClient.setQueryData(notificationUnreadCountKey(), 0);
    },
    onSettled: () => reconcile(queryClient),
  });
}
