import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { notificationsApi } from "@/lib/notifications-api";
import { useAuth } from "@/lib/auth-provider";
import { notificationListKey, notificationUnreadCountKey } from "../api/queries";
import { useIsChangingReadState } from "./use-notifications-mutations";

const PAGE_SIZE = 20;
const REFRESH_MS = 30_000;

export function useNotificationInbox(status: "all" | "unread") {
  const { user } = useAuth();
  const isChangingReadState = useIsChangingReadState();

  return useInfiniteQuery({
    queryKey: notificationListKey(status),
    initialPageParam: 1,
    queryFn: ({ pageParam }) =>
      notificationsApi.listNotifications({ page: pageParam, pageSize: PAGE_SIZE, status }),
    getNextPageParam: ({ pageInfo }) => (pageInfo.hasNextPage ? pageInfo.page + 1 : undefined),
    // New arrivals shift the pages, so one notification can appear on two of them.
    select: ({ pages }) => [
      ...new Map(pages.flatMap(({ items }) => items).map((item) => [item.id, item])).values(),
    ],
    enabled: !!user && !isChangingReadState,
    staleTime: 0,
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
  });
}

export function useUnreadNotificationsCount() {
  const { user } = useAuth();
  const isChangingReadState = useIsChangingReadState();

  return useQuery({
    queryKey: notificationUnreadCountKey(),
    queryFn: async () => (await notificationsApi.getUnreadCount()).count,
    enabled: !!user && !isChangingReadState,
    staleTime: REFRESH_MS,
    refetchInterval: REFRESH_MS,
    refetchOnWindowFocus: true,
  });
}
