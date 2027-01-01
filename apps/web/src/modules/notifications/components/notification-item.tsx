import { useLayoutEffect, useRef } from "react";
import { Check } from "lucide-react";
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
  // Muted text is too faint on the tint of an unread row.
  const detailColor = isUnread ? "text-foreground/70" : "text-muted-foreground";
  const markRead = () => {
    if (isUnread) {
      onMarkRead(notification.id);
    }
  };

  // Marking in place removes the focused control, so keep the focus on the row.
  const row = useRef<HTMLLIElement>(null);
  const markReadInPlace = () => {
    row.current?.focus();
    markRead();
  };
  // A row that leaves the Unread list hands the focus to its neighbor.
  useLayoutEffect(() => {
    const element = row.current;
    return () => {
      if (element?.contains(document.activeElement)) {
        const next =
          element.nextElementSibling ??
          element.previousElementSibling ??
          element.closest("[role=tabpanel], [role=dialog]");
        if (next instanceof HTMLElement) {
          next.focus();
        }
      }
    };
  }, []);

  const content = (
    <>
      <span
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground",
          isUnread && "bg-primary/10 text-primary",
          isUnread &&
            notification.severity === "warning" &&
            "bg-warning/10 text-amber-700 dark:text-amber-400",
          isUnread &&
            notification.severity === "critical" &&
            "bg-red-500/10 text-red-700 dark:text-red-400"
        )}
      >
        <Icon className="size-5" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1 space-y-0.5">
        <span
          className={cn(
            "block break-words pr-8 text-sm text-foreground",
            isUnread ? "font-semibold" : "font-medium"
          )}
        >
          {isUnread && <span className="sr-only">{t("notifications.unread")}: </span>}
          {notification.severity !== "info" && (
            <span className="sr-only">
              {t(`notifications.severity.${notification.severity}`)}:{" "}
            </span>
          )}
          {title}
        </span>
        {notification.body && (
          <span
            className={cn(
              "break-words text-sm",
              detailColor,
              // A written message has no other screen that shows the rest of it.
              notification.type === NOTIFICATION_BROADCAST_TYPE
                ? "block whitespace-pre-line"
                : "line-clamp-2"
            )}
          >
            {notification.body}
          </span>
        )}
        <time dateTime={notification.createdAt} className={cn("block text-xs", detailColor)}>
          {formatNotificationTime(notification.createdAt, i18n.language ?? "en")}
        </time>
      </span>
    </>
  );
  const rowClass =
    "flex w-full gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

  return (
    <li
      ref={row}
      tabIndex={-1}
      className={cn(
        "relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        isUnread && "bg-sky-500/5"
      )}
    >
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
        <button type="button" className={rowClass} onClick={markReadInPlace}>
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
          className="group absolute right-0 top-0 flex size-11 items-center justify-center rounded-full focus-visible:outline-none"
          onClick={markReadInPlace}
        >
          <span
            aria-hidden="true"
            className="flex size-6 items-center justify-center rounded-full border border-border bg-card text-sky-600 transition-colors group-hover:border-current group-focus-visible:ring-2 group-focus-visible:ring-ring dark:text-sky-400"
          >
            <span className="size-2 rounded-full bg-current group-hover:hidden group-focus-visible:hidden" />
            <Check className="hidden size-4 group-hover:block group-focus-visible:block" />
          </span>
        </button>
      )}
    </li>
  );
}
