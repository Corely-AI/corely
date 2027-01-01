import {
  hashKey,
  useIsMutating,
  useMutation,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
  type QueryKey,
} from "@tanstack/react-query";
import type { ListNotificationsResponse, NotificationListItem } from "@corely/contracts";
import { notificationsApi } from "@/lib/notifications-api";
import { notificationListKey, notificationUnreadCountKey } from "../api/queries";

const readMutationKey = ["notifications", "read"];

/**
 * True while a read change waits for its answer. Inbox queries pause meanwhile, because a refresh
 * would replace the optimistic values that confirming or undoing the change builds on. A change
 * paused offline does not count: it can outlive the page, and must not block the inbox.
 */
export const useIsChangingReadState = () =>
  useIsMutating({
    mutationKey: readMutationKey,
    predicate: ({ state }) => !state.isPaused,
  }) > 0;

/**
 * One optimistic change. It stays plain data because the offline cache stores the context of a
 * paused mutation, and IndexedDB rejects functions. The keys are fixed at the start, so a workspace
 * switch cannot redirect a late response.
 */
interface ReadChange {
  listKey: QueryKey;
  countKey: QueryKey;
  id?: string;
  readAt: string;
  changedIds: string[];
  removed: number;
}

const updateItems = (
  queryClient: QueryClient,
  listKey: QueryKey,
  update: (item: NotificationListItem) => NotificationListItem
) =>
  queryClient.setQueriesData<InfiniteData<ListNotificationsResponse>>(
    { queryKey: listKey },
    (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) => ({ ...page, items: page.items.map(update) })),
      }
  );

/** Marks one cached notification read, or all of them without an id. */
function applyRead(
  queryClient: QueryClient,
  { listKey, countKey, id }: Pick<ReadChange, "listKey" | "countKey" | "id">
): ReadChange {
  const readAt = new Date().toISOString();
  const changedIds = new Set<string>();
  updateItems(queryClient, listKey, (item) => {
    if (item.readAt || (id && item.id !== id)) {
      return item;
    }
    changedIds.add(item.id);
    return { ...item, readAt };
  });
  const before = queryClient.getQueryData<number>(countKey) ?? 0;
  const after = id ? Math.max(0, before - changedIds.size) : 0;
  queryClient.setQueryData<number>(countKey, (count) => count && after);
  return { listKey, countKey, id, readAt, changedIds: [...changedIds], removed: before - after };
}

async function startRead(queryClient: QueryClient, id?: string): Promise<ReadChange> {
  const keys = { listKey: notificationListKey(), countKey: notificationUnreadCountKey(), id };
  await Promise.all([
    queryClient.cancelQueries({ queryKey: keys.listKey }),
    queryClient.cancelQueries({ queryKey: keys.countKey }),
  ]);
  return applyRead(queryClient, keys);
}

/** Reverts only what this change did. */
function undoRead(queryClient: QueryClient, change: ReadChange | undefined) {
  if (!change) {
    return;
  }
  const { listKey, countKey, readAt, changedIds, removed } = change;
  updateItems(queryClient, listKey, (item) =>
    changedIds.includes(item.id) && item.readAt === readAt ? { ...item, readAt: null } : item
  );
  queryClient.setQueryData<number>(countKey, (count) =>
    count === undefined ? undefined : count + removed
  );
}

/** Everything is read on the server, so a request that fails later has nothing left to undo. */
function dropPendingUndo(queryClient: QueryClient, countKey: QueryKey) {
  const pending = queryClient
    .getMutationCache()
    .findAll({ mutationKey: readMutationKey, status: "pending" });
  for (const { state } of pending) {
    const change = state.context as ReadChange | undefined;
    if (change && hashKey(change.countKey) === hashKey(countKey)) {
      change.changedIds = [];
      change.removed = 0;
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
    onSuccess: (_data, _id, change) => void applyRead(queryClient, change),
    onError: (_error, _id, change) => undoRead(queryClient, change),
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
      applyRead(queryClient, change);
      dropPendingUndo(queryClient, change.countKey);
    },
    onError: (_error, _variables, change) => undoRead(queryClient, change),
    onSettled: () => reconcile(queryClient),
  });
}
