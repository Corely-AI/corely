import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Badge, Button, LoadingSkeleton } from "@corely/ui";
import { crmAudienceApi } from "@corely/web-shared/lib/crm-audience-api";
import { useCrmAudience } from "../hooks/use-crm-audience";
import { ImportError } from "./crm-import-ui";
import { useFormatDate } from "./crm-audience-ui";
import { CrmEmailPermissionDialog } from "./crm-email-permission-dialog";

/** Why this contact may receive CRM email, with an audited edit for audience managers. */
export function CrmEmailPermissionCard({
  partyId,
  disabled,
}: {
  partyId: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const formatDate = useFormatDate();
  const { key, canManageAudience } = useCrmAudience();
  const [editing, setEditing] = useState(false);
  const query = useQuery({
    queryKey: key("email-permission", partyId),
    queryFn: () => crmAudienceApi.emailPermission(partyId),
    meta: { persist: false },
  });
  const permission = query.data;
  return (
    <section
      className="space-y-4 rounded-lg border bg-card p-5"
      aria-labelledby="email-permission-title"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="email-permission-title" className="text-lg font-semibold">
            {t("crm.audience.permission.title")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("crm.audience.permission.help")}</p>
        </div>
        {canManageAudience && !disabled && permission && (
          <Button variant="outline" onClick={() => setEditing(true)}>
            {t("crm.audience.permission.edit")}
          </Button>
        )}
      </div>
      {query.isPending ? (
        <LoadingSkeleton variant="cards" label={t("common.loading")} />
      ) : query.isError ? (
        <ImportError error={query.error} retry={() => void query.refetch()} />
      ) : (
        <dl className="grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-sm text-muted-foreground">
              {t("crm.audience.permission.basisLabel")}
            </dt>
            <dd>
              <Badge
                className="text-foreground"
                variant={permission.basis === "NONE" ? "muted" : "success"}
              >
                {t("crm.audience.permission.basis." + permission.basis)}
              </Badge>
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">{t("crm.audience.permission.source")}</dt>
            <dd className="break-words">{permission.source || "—"}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">
              {t("crm.audience.permission.grantedAt")}
            </dt>
            <dd>{formatDate(permission.grantedAt)}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">
              {t("crm.audience.permission.lastReason")}
            </dt>
            <dd className="break-words">{permission.reason || "—"}</dd>
            {permission.recordedAt && (
              <dd className="text-xs text-muted-foreground">
                {t("crm.audience.permission.recordedAt", {
                  date: formatDate(permission.recordedAt),
                })}
              </dd>
            )}
          </div>
        </dl>
      )}
      {permission && editing && (
        <CrmEmailPermissionDialog
          partyId={partyId}
          current={permission}
          onClose={() => setEditing(false)}
        />
      )}
    </section>
  );
}
