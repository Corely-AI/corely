import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { NOTIFICATION_BROADCAST_TYPE, type NotificationListItem } from "@corely/contracts";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { cn } from "@/shared/lib/utils";
import {
  formatNotificationTime,
  isRequestReminder,
  notificationIcon,
} from "./notification-presentation";

export interface NotificationItemProps {
  notification: NotificationListItem;
  onMarkRead: (id: string) => void;
  /** Called after a row that leads somewhere is opened. */
  onNavigate?: () => void;
}

/** One inbox row. Opening it marks it read; the dot marks it read in place. */
export function NotificationItem({ notification, onMarkRead, onNavigate }: NotificationItemProps) {
  const { t, i18n } = useTranslation();
  const uiCopy = useUiCopy("ui.notifications-notification-item");
  const isUnread = !notification.readAt;
  const Icon = notificationIcon(notification);
  const title = isRequestReminder(notification)
    ? uiCopy("request-awaiting-review")
    : notification.title;
  const markRead = () => {
    if (isUnread) {
      onMarkRead(notification.id);
    }
  };

  const content = (
    <>
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground",
          isUnread && "bg-primary/10 text-primary",
          isUnread && notification.severity === "warning" && "bg-warning/10 text-warning",
          isUnread && notification.severity === "critical" && "bg-destructive/10 text-destructive"
        )}
      >
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1 space-y-0.5">
        <span
          className={cn(
            "block break-words pr-7 text-sm text-foreground",
            isUnread ? "font-semibold" : "font-medium"
          )}
        >
          {isUnread && <span className="sr-only">{t("notifications.unread")}: </span>}
          {title}
        </span>
        {notification.body && (
          <span
            className={cn(
              "break-words text-sm text-muted-foreground",
              // A written message has no other screen that shows the rest of it.
              notification.type === NOTIFICATION_BROADCAST_TYPE
                ? "block whitespace-pre-line"
                : "line-clamp-2"
            )}
          >
            {notification.body}
          </span>
        )}
        <time dateTime={notification.createdAt} className="block text-xs text-muted-foreground">
          {formatNotificationTime(notification.createdAt, i18n.language ?? "en")}
        </time>
      </span>
    </>
  );
  const rowClass =
    "flex w-full gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

  return (
    <li className="relative">
      {notification.resource.url ? (
        <Link
          to={notification.resource.url}
          className={rowClass}
          onClick={() => {
            markRead();
            onNavigate?.();
          }}
        >
          {content}
        </Link>
      ) : isUnread ? (
        <button type="button" className={rowClass} onClick={markRead}>
          {content}
        </button>
      ) : (
        <div className={cn(rowClass, "hover:bg-transparent")}>{content}</div>
      )}
      {isUnread && (
        <button
          type="button"
          title={uiCopy("mark-as-read")}
          aria-label={`${uiCopy("mark-as-read")}: ${title}`}
          className="group absolute right-1.5 top-1.5 flex size-8 items-center justify-center rounded-full hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={markRead}
        >
          <span className="size-2 rounded-full bg-primary" aria-hidden="true" />
        </button>
      )}
    </li>
  );
}
