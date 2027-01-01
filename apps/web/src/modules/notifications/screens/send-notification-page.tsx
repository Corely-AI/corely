import { useTranslation } from "react-i18next";
import { NOTIFICATION_BROADCAST_PERMISSION } from "@corely/contracts";
import { Card, CardContent, CardHeader, CardTitle } from "@corely/ui";
import { PageLoadingSkeleton } from "@/shared/components/page-loading-skeleton";
import { PageHeader, PageLayout } from "@/shared/crud";
import { hasPermission, useEffectivePermissions } from "@/shared/lib/permissions";
import { BroadcastHistory } from "../components/broadcast-history";
import { SendNotificationForm } from "../components/send-notification-form";

export function SendNotificationPage() {
  const { t } = useTranslation();
  const access = useEffectivePermissions();

  if (access.isPending) {
    return <PageLoadingSkeleton />;
  }
  const canSend = hasPermission(access.data?.permissions, NOTIFICATION_BROADCAST_PERMISSION);

  return (
    <PageLayout>
      <PageHeader
        title={t("notifications.send.title")}
        subtitle={canSend ? t("notifications.send.subtitle") : undefined}
        back={{ to: "/notifications", label: t("common.back") }}
      />
      {canSend ? (
        <>
          <Card>
            <CardContent className="pt-6">
              <SendNotificationForm />
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t("notifications.history.title")}</CardTitle>
            </CardHeader>
            <CardContent>
              <BroadcastHistory />
            </CardContent>
          </Card>
        </>
      ) : (
        <p role="alert" className="text-sm text-muted-foreground">
          {t("notifications.send.denied")}
        </p>
      )}
    </PageLayout>
  );
}
