import { useState } from "react";
import { Bell } from "lucide-react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button, Popover, PopoverContent, PopoverTrigger } from "@corely/ui";
import { useUnreadNotificationsCount } from "../hooks/use-notifications-queries";
import { MarkAllReadButton } from "./mark-all-read-button";
import { NotificationInbox } from "./notification-inbox";

const MAX_BADGE = 9;

/** Opens the inbox panel and shows the unread count. */
export function NotificationBell() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const { data: unreadCount = 0 } = useUnreadNotificationsCount();
  const close = () => setOpen(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative text-muted-foreground hover:text-foreground"
          aria-label={
            unreadCount > 0
              ? t("notifications.bellUnread", { count: unreadCount })
              : t("notifications.title")
          }
        >
          <Bell className="size-5" aria-hidden="true" />
          {unreadCount > 0 && (
            <span
              aria-hidden="true"
              data-testid="notification-badge"
              className="absolute right-0.5 top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-red-700 px-1 text-[11px] font-bold tabular-nums leading-none text-white"
            >
              {unreadCount > MAX_BADGE ? `${MAX_BADGE}+` : unreadCount}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={12}
        aria-label={t("notifications.title")}
        // Focus the panel, not "Mark all as read", so a repeated Enter on the bell changes nothing.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          if (event.currentTarget instanceof HTMLElement) {
            event.currentTarget.focus();
          }
        }}
        className="flex max-h-[min(32rem,var(--radix-popover-content-available-height))] w-[min(24rem,calc(100vw-1.5rem))] flex-col overflow-hidden p-0"
      >
        <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-2 border-b border-border px-4 py-2">
          <h2 className="font-semibold">{t("notifications.title")}</h2>
          <MarkAllReadButton variant="ghost" size="sm" />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <NotificationInbox status="all" onNavigate={close} />
        </div>
        <div className="shrink-0 border-t border-border p-2">
          <Button variant="ghost" size="sm" className="w-full" asChild>
            <Link to="/notifications" onClick={close}>
              {t("notifications.viewAll")}
            </Link>
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
