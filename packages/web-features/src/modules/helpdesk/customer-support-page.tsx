import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import { Button, Card, CardContent, CardHeader, CardTitle, LoadingSkeleton } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { workspacesApi } from "@corely/web-shared/shared/workspaces/workspaces-api";
import { customerSupportPath, type CustomerSupportClient } from "./customer-support-client";
import { useCustomerSupportAccess } from "./use-customer-support-access";
import { customerSupportCopy, customerSupportStatusCopy } from "./customer-support-copy";
import { CustomerSupportDetailView } from "./customer-support-detail";
import { CustomerSupportEmailIntake } from "./customer-support-email-intake";
import { customerEmailCopy } from "./customer-support-email-copy";
import { LogCustomerSupportQuestion } from "./customer-support-log";
import { CustomerSupportQueue } from "./customer-support-queue";
import { CustomerSupportSettingsView } from "./customer-support-settings";
import { type SupportMember } from "./helpdesk-copy";
import { isDenied } from "./ticket-list-shared";

export type CustomerSupportViewProps = {
  client: CustomerSupportClient;
  locale: string;
  scope: string;
  loadMembers: () => Promise<SupportMember[]>;
};

export type CustomerSupportView = "queue" | "detail" | "new" | "settings" | "email-intake";

function useCustomerSupport() {
  const { activeWorkspaceId } = useWorkspace();
  const { access, client, scope } = useCustomerSupportAccess();
  const { i18n } = useTranslation();
  const locale = i18n.language.split("-")[0];
  const loadMembers = useCallback(async () => {
    if (!activeWorkspaceId) {
      return [];
    }
    const { members } = await workspacesApi.listMembers(activeWorkspaceId);
    return members
      .filter((member) => member.status === "ACTIVE")
      .map((member) => ({
        userId: member.userId,
        name: member.name || member.email || member.userId,
      }));
  }, [activeWorkspaceId]);
  return { access, client, scope, locale, loadMembers };
}

export function CustomerSupportSettingsEntry() {
  const { access, locale } = useCustomerSupport();
  const c = customerSupportCopy(locale);
  if (!access.data?.canConfigure || access.isError) {
    return null;
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{c.title}</CardTitle>
      </CardHeader>
      <CardContent>
        <Button asChild variant="outline">
          <Link to={`${customerSupportPath}/settings`}>{c.settings}</Link>
        </Button>
      </CardContent>
    </Card>
  );
}

export function CustomerSupportPage({ view }: { view: CustomerSupportView }) {
  const { id = "" } = useParams();
  const { access, ...shared } = useCustomerSupport();
  const { locale, scope } = shared;
  const c = customerSupportCopy(locale);
  const t = customerSupportStatusCopy(locale);
  const title =
    view === "settings"
      ? c.settings
      : view === "email-intake"
        ? customerEmailCopy(locale).title
        : c.title;

  if (access.isPending || access.isError) {
    return (
      <PageLayout>
        <PageHeader title={title} />
        {access.isPending ? (
          <LoadingSkeleton variant="list" label={t.loading} />
        ) : (
          <div className="space-y-3" role="alert">
            <p>{isDenied(access.error) ? t.denied : t.loadFailed}</p>
            <Button variant="outline" onClick={() => void access.refetch()}>
              {t.retry}
            </Button>
          </div>
        )}
      </PageLayout>
    );
  }
  if (view === "settings" && access.data.canConfigure) {
    return <CustomerSupportSettingsView key={scope} {...shared} />;
  }
  if (view === "settings" || !access.data.canManage) {
    return (
      <PageLayout>
        <PageHeader title={title} />
        <p role="status">{access.data.enabled ? t.denied : c.off}</p>
        {access.data.canConfigure && (
          <Button asChild variant="outline">
            <Link to={`${customerSupportPath}/settings`}>{c.settings}</Link>
          </Button>
        )}
      </PageLayout>
    );
  }
  switch (view) {
    case "queue":
      return (
        <CustomerSupportQueue key={scope} {...shared} canConfigure={access.data.canConfigure} />
      );
    case "detail":
      return <CustomerSupportDetailView key={`${scope}:${id}`} {...shared} id={id} />;
    case "new":
      return <LogCustomerSupportQuestion key={scope} {...shared} />;
    case "email-intake":
      return <CustomerSupportEmailIntake key={scope} {...shared} />;
  }
}
