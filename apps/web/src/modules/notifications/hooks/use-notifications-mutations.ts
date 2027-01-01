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

interface ReadChange {
  /** The unread count this change belongs to, which also identifies the workspace. */
  countKey: string;
  /** Applies the change again after the server accepted it. */
  confirm: () => void;
  undo: () => void;
}

/**
 * Marks one cached notification read, or all of them without an id. Undo reverts only this change.
 * The keys are fixed at the start, so a workspace switch cannot redirect a late response.
 */
async function startRead(queryClient: QueryClient, id?: string): Promise<ReadChange> {
  const listKey = notificationListKey();
  const countKey = notificationUnreadCountKey();
  const updateItems = (update: (item: NotificationListItem) => NotificationListItem) =>
    queryClient.setQueriesData<InfiniteData<ListNotificationsResponse>>(
      { queryKey: listKey },
      (data) =>
        data && {
          ...data,
          pages: data.pages.map((page) => ({ ...page, items: page.items.map(update) })),
        }
    );
  const markRead = () => {
    const readAt = new Date().toISOString();
    const changed = new Set<string>();
    updateItems((item) => {
      if (item.readAt || (id && item.id !== id)) {
        return item;
      }
      changed.add(item.id);
      return { ...item, readAt };
    });
    const before = queryClient.getQueryData<number>(countKey) ?? 0;
    const after = id ? Math.max(0, before - changed.size) : 0;
    queryClient.setQueryData<number>(countKey, (count) => count && after);
    return { readAt, changed, removed: before - after };
  };

  await Promise.all([
    queryClient.cancelQueries({ queryKey: listKey }),
    queryClient.cancelQueries({ queryKey: countKey }),
  ]);
  const { readAt, changed, removed } = markRead();
  return {
    countKey: JSON.stringify(countKey),
    confirm: () => void markRead(),
    undo: () => {
      updateItems((item) =>
        changed.has(item.id) && item.readAt === readAt ? { ...item, readAt: null } : item
      );
      queryClient.setQueryData<number>(countKey, (count) =>
        count === undefined ? undefined : count + removed
      );
    },
  };
}

/** Everything is read on the server, so a request that fails later has nothing left to undo. */
function dropPendingUndo(queryClient: QueryClient, countKey: string) {
  const pending = queryClient
    .getMutationCache()
    .findAll({ mutationKey: readMutationKey, status: "pending" });
  for (const { state } of pending) {
    const change = state.context as ReadChange | undefined;
    if (change?.countKey === countKey) {
      change.undo = () => undefined;
    }
  }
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
    onMutate: (id) => startRead(queryClient, id),
    onSuccess: (_data, _id, change) => change.confirm(),
    onError: (_error, _id, change) => change?.undo(),
    onSettled: () => reconcile(queryClient),
  });
}

export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationKey: readMutationKey,
    mutationFn: () => notificationsApi.markAllRead(),
    onMutate: () => startRead(queryClient),
    onSuccess: (_data, _variables, change) => {
      change.confirm();
      dropPendingUndo(queryClient, change.countKey);
    },
    onError: (_error, _variables, change) => change?.undo(),
    onSettled: () => reconcile(queryClient),
  });
}
