import { BellOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button, LoadingSkeleton, Skeleton } from "@corely/ui";
import {
  useIsChangingReadState,
  useMarkNotificationRead,
} from "../hooks/use-notifications-mutations";
import { useNotificationInbox } from "../hooks/use-notifications-queries";
import { NotificationItem } from "./notification-item";

/** Inbox rows with their loading, error, empty and load-more states. */
export function NotificationInbox({
  status,
  onNavigate,
}: {
  status: "all" | "unread";
  onNavigate?: () => void;
}) {
  const { t } = useTranslation();
  const inbox = useNotificationInbox(status);
  const markRead = useMarkNotificationRead();
  // A manual fetch ignores the pause of the query, so its buttons wait as well.
  const isChangingReadState = useIsChangingReadState();

  if (inbox.isPending) {
    return (
      <LoadingSkeleton label={t("common.loading")}>
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="flex gap-3 px-4 py-3">
            <Skeleton className="size-9 shrink-0 rounded-full" />
            <div className="flex-1 space-y-2 py-0.5">
              <Skeleton className="h-4 w-3/5" />
              <Skeleton className="h-3 w-11/12" />
              <Skeleton className="h-3 w-1/4" />
            </div>
          </div>
        ))}
      </LoadingSkeleton>
    );
  }

  if (!inbox.data) {
    return (
      <div role="alert" className="flex flex-col items-center gap-2 px-6 py-12 text-center">
        <p className="font-semibold text-foreground">{t("notifications.errorTitle")}</p>
        <p className="text-sm text-muted-foreground">{t("notifications.errorBody")}</p>
        <Button
          variant="outline"
          size="sm"
          disabled={isChangingReadState}
          onClick={() => void inbox.refetch()}
        >
          {t("common.retry")}
        </Button>
      </div>
    );
  }

  if (inbox.data.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
        <span className="rounded-full bg-muted p-3 text-muted-foreground">
          <BellOff className="size-6" aria-hidden="true" />
        </span>
        <p className="font-semibold text-foreground">{t("notifications.emptyTitle")}</p>
        <p className="text-sm text-muted-foreground">
          {t(status === "unread" ? "notifications.emptyUnread" : "notifications.emptyAll")}
        </p>
      </div>
    );
  }

  return (
    <>
      <ul className="divide-y divide-border">
        {inbox.data.map((notification) => (
          <NotificationItem
            key={notification.id}
            notification={notification}
            onMarkRead={markRead.mutate}
            onNavigate={onNavigate}
          />
        ))}
      </ul>
      {inbox.hasNextPage && (
        <div className="border-t border-border p-2 text-center">
          <Button
            variant="ghost"
            size="sm"
            disabled={inbox.isFetchingNextPage || isChangingReadState}
            onClick={() => void inbox.fetchNextPage()}
          >
            {t(inbox.isFetchingNextPage ? "common.loading" : "common.loadMore")}
          </Button>
        </div>
      )}
    </>
  );
}
