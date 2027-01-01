import { CheckCheck } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button, type ButtonProps } from "@corely/ui";
import { useMarkAllNotificationsRead } from "../hooks/use-notifications-mutations";
import { useUnreadNotificationsCount } from "../hooks/use-notifications-queries";

export function MarkAllReadButton(props: Pick<ButtonProps, "variant" | "size">) {
  const { t } = useTranslation();
  const { data: unreadCount = 0 } = useUnreadNotificationsCount();
  const markAllRead = useMarkAllNotificationsRead();

  if (unreadCount === 0) {
    return null;
  }
  return (
    <Button {...props} disabled={markAllRead.isPending} onClick={() => markAllRead.mutate()}>
      <CheckCheck className="size-4" aria-hidden="true" />
      {t("notifications.markAllRead")}
    </Button>
  );
}
