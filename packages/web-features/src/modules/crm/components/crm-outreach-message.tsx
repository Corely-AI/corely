import { Link } from "react-router-dom";
import { useState } from "react";
import type { CrmMailRecordTarget } from "@corely/contracts";
import { CrmOutreachFollowUp } from "./crm-outreach-follow-up";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  LoadingSkeleton,
} from "@corely/ui";
import { normalizeError } from "@corely/api-client";
import { crmMailApi } from "@corely/web-shared/lib/crm-mail-api";
import { hasPermission } from "@corely/web-shared/shared/lib/permissions";
import { formatDateTime } from "@corely/web-shared/shared/lib/formatters";
import { useCrmSearchScope } from "../hooks/use-crm-favorites";

export function CrmOutreachMessage({
  activityId,
  target,
}: {
  activityId: string;
  target?: CrmMailRecordTarget;
}) {
  const { t, i18n } = useTranslation();
  const { key, permissions } = useCrmSearchScope();
  const [open, setOpen] = useState(false);
  const permitted = hasPermission(permissions.data?.permissions, "crm.mail.read");
  const message = useQuery({
    queryKey: key("outreach-message", activityId),
    queryFn: ({ signal }) => crmMailApi.outreach(activityId, signal),
    enabled: permitted,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    meta: { persist: false },
  });
  const denied = message.isError && [403, 404].includes(normalizeError(message.error).status ?? 0);
  if (!permitted || denied) {
    return <p className="text-sm text-muted-foreground">{t("crm.outreach.private")}</p>;
  }
  if (message.isPending) {
    return <LoadingSkeleton variant="cards" label={t("common.loading")} />;
  }
  if (message.isError || !message.data) {
    return (
      <Button variant="ghost" onClick={() => void message.refetch()}>
        {t("common.retry")}
      </Button>
    );
  }
  const email = message.data;
  const engagement = email.engagement;
  return (
    <div className="space-y-2 break-words text-sm">
      <p className="font-medium">{email.subject}</p>
      <dl className="grid gap-1">
        <div>
          <dt className="inline text-muted-foreground">{t("crm.outreach.from")} </dt>
          <dd className="inline">{email.from?.email}</dd>
        </div>
        <div>
          <dt className="inline text-muted-foreground">{t("crm.mail.to")} </dt>
          <dd className="inline">{email.to.map(({ email }) => email).join(", ")}</dd>
        </div>
      </dl>
      {engagement && (
        <div className="space-y-2">
          <dl className="grid gap-1">
            <div>
              <dt className="inline text-muted-foreground">{t("crm.outreach.trackedOpens")} </dt>
              <dd className="inline">{engagement.openCount.toLocaleString(i18n.language)}</dd>
            </div>
            {engagement.firstOpenedAt && (
              <div>
                <dt className="inline text-muted-foreground">
                  {t("crm.outreach.firstTrackedOpen")}{" "}
                </dt>
                <dd className="inline">
                  <time dateTime={engagement.firstOpenedAt}>
                    {formatDateTime(engagement.firstOpenedAt, i18n.language)}
                  </time>
                </dd>
              </div>
            )}
            <div>
              <dt className="inline text-muted-foreground">{t("crm.outreach.trackedClicks")} </dt>
              <dd className="inline">{engagement.clickCount.toLocaleString(i18n.language)}</dd>
            </div>
          </dl>
          {engagement.recentClicks.length > 0 && (
            <details>
              <summary className="cursor-pointer font-medium">
                {t("crm.outreach.recentClicks")}
              </summary>
              <ul className="ms-4 mt-2 list-disc space-y-1">
                {engagement.recentClicks.map(({ clickedAt, domain }, index) => (
                  <li key={`${clickedAt}-${index}`}>
                    {domain && <span className="me-2">{domain}</span>}
                    <time dateTime={clickedAt}>{formatDateTime(clickedAt, i18n.language)}</time>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <p className="text-muted-foreground">{t("crm.outreach.trackingHelp")}</p>
        </div>
      )}
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        {t("crm.outreach.view")}
      </Button>
      {target && email.replySubject && (
        <Button size="sm" variant="outline" className="ms-2" asChild>
          <Link
            to={
              "/crm/mail?" +
              new URLSearchParams({
                record: target.type,
                recordId: target.id,
                reply: activityId,
              }).toString()
            }
          >
            {t("crm.outreach.reply")}
          </Link>
        </Button>
      )}
      {target && <CrmOutreachFollowUp target={target} />}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          closeLabel={t("common.close")}
          className="max-h-[90dvh] overflow-y-auto break-words"
        >
          <DialogHeader>
            <DialogTitle>{email.subject}</DialogTitle>
            <DialogDescription>{t("crm.outreach.preview")}</DialogDescription>
          </DialogHeader>
          <p className="whitespace-pre-wrap">
            {email.bodyPreview || email.snippet || t("crm.outreach.noPreview")}
          </p>
        </DialogContent>
      </Dialog>
    </div>
  );
}
