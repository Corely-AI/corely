import { useState } from "react";
import { Send } from "lucide-react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { NOTIFICATION_BROADCAST_PERMISSION } from "@corely/contracts";
import { Badge, Button, Tabs, TabsContent, TabsList, TabsTrigger } from "@corely/ui";
import { CrudListPageLayout } from "@/shared/crud";
import { hasPermission, useEffectivePermissions } from "@/shared/lib/permissions";
import { MarkAllReadButton } from "../components/mark-all-read-button";
import { NotificationInbox } from "../components/notification-inbox";
import { useUnreadNotificationsCount } from "../hooks/use-notifications-queries";

const tabs = ["all", "unread"] as const;

export function NotificationsPage() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<string>("all");
  const { data: unreadCount = 0 } = useUnreadNotificationsCount();
  const { data: access } = useEffectivePermissions();

  return (
    <Tabs value={tab} onValueChange={setTab}>
      <CrudListPageLayout
        title={t("notifications.title")}
        primaryAction={
          <div className="flex flex-wrap items-center gap-2">
            <MarkAllReadButton variant="outline" />
            {hasPermission(access?.permissions, NOTIFICATION_BROADCAST_PERMISSION) && (
              <Button asChild>
                <Link to="/notifications/send">
                  <Send className="size-4" aria-hidden="true" />
                  {t("notifications.send.title")}
                </Link>
              </Button>
            )}
          </div>
        }
        toolbar={
          <TabsList>
            <TabsTrigger value="all">{t("notifications.all")}</TabsTrigger>
            <TabsTrigger value="unread">
              {t("notifications.unread")}
              {unreadCount > 0 && (
                <Badge variant="secondary" className="ml-2 tabular-nums">
                  {unreadCount}
                </Badge>
              )}
            </TabsTrigger>
          </TabsList>
        }
      >
        {tabs.map((status) => (
          <TabsContent key={status} value={status} className="mt-0">
            <NotificationInbox status={status} />
          </TabsContent>
        ))}
      </CrudListPageLayout>
    </Tabs>
  );
}
