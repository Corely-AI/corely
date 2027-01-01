import { CheckCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button, type ButtonProps } from "@corely/ui";
import { cn } from "@/shared/lib/utils";
import { useMarkAllNotificationsRead } from "../hooks/use-notifications-mutations";
import { useUnreadNotificationsCount } from "../hooks/use-notifications-queries";

export function MarkAllReadButton({
  compact,
  ...props
}: Pick<ButtonProps, "variant" | "size"> & {
  /** Shows only the icon on phones. The label stays available to assistive technology. */
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const { data: unreadCount = 0 } = useUnreadNotificationsCount();
  const markAllRead = useMarkAllNotificationsRead();

  if (unreadCount === 0) {
    return null;
  }
  return (
    <Button
      {...props}
      className={cn(compact && "max-sm:w-11 max-sm:px-0")}
      title={compact ? t("notifications.markAllRead") : undefined}
      disabled={markAllRead.isPending}
      onClick={() => markAllRead.mutate()}
    >
      <CheckCheck className="size-4" aria-hidden="true" />
      <span className={cn(compact && "max-sm:sr-only")}>{t("notifications.markAllRead")}</span>
    </Button>
  );
}
