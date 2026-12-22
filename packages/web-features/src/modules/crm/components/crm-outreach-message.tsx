import { Link, useLocation } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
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
import { useCrmSearchScope } from "../hooks/use-crm-favorites";

export function CrmOutreachMessage({
  activityId,
  target,
}: {
  activityId: string;
  target?: CrmMailRecordTarget;
}) {
  const { t } = useTranslation();
  const { key, permissions } = useCrmSearchScope();
  const [open, setOpen] = useState(false);
  const { hash } = useLocation();
  const anchor = `crm-outreach-${activityId}`;
  const source = useRef<HTMLDivElement>(null);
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
  useEffect(() => {
    if (hash === "#" + anchor && permitted && message.isSuccess) {
      source.current?.focus();
    }
  }, [anchor, hash, message.isSuccess, permitted]);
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
  return (
    <div id={anchor} ref={source} tabIndex={-1} className="space-y-2 break-words text-sm">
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
