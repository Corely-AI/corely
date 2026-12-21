import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button, LoadingSkeleton } from "@corely/ui";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { useCrmIdentityContext } from "../hooks/use-crm-identities";
import { useLeadAccess } from "./lead-links";
export function CrmSalesHistory({ id, active }: { id: string; active: boolean }) {
  const { key } = useCrmIdentityContext();
  const { edit, read } = useLeadAccess();
  const { t, i18n } = useTranslation();
  const query = useQuery({
    queryKey: key("sales-history", id),
    queryFn: () => crmApi.salesHistory(id),
    enabled: read,
    meta: { persist: false },
  });
  if (!read) {
    return null;
  }
  const rows = [
    ...(query.data?.leads ?? []).map((l) => ({
      ...l,
      kind: "lead" as const,
      label:
        l.title ||
        l.companyName ||
        [l.firstName, l.lastName].filter(Boolean).join(" ") ||
        t("crm.inquiry.lead"),
      url: "/crm/leads/" + l.id,
    })),
    ...(query.data?.deals ?? []).map((d) => ({
      ...d,
      kind: "deal" as const,
      label: d.title,
      url: "/crm/deals/" + d.id,
    })),
  ].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return (
    <section className="rounded-lg border bg-card p-5 space-y-3">
      <div className="flex flex-wrap gap-3 justify-between items-center">
        <h2 className="text-lg font-semibold">{t("crm.inquiry.history")}</h2>
        {active && edit && (
          <Button asChild variant="outline">
            <Link to={`/crm/leads/new?partyId=${encodeURIComponent(id)}`}>
              {t("crm.inquiry.newLead")}
            </Link>
          </Button>
        )}
      </div>
      {query.isPending ? (
        <LoadingSkeleton variant="cards" label={t("common.loading")} />
      ) : query.isError ? (
        <Button variant="outline" onClick={() => void query.refetch()}>
          {t("common.retry")}
        </Button>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("crm.inquiry.empty")}</p>
      ) : (
        <ul className="divide-y">
          {rows.map((row) => (
            <li
              key={row.url}
              className="grid grid-cols-[auto_1fr_auto] sm:flex sm:flex-wrap gap-x-3 gap-y-1 items-center py-3 text-sm"
            >
              <span className="text-muted-foreground">{t("crm.inquiry." + row.kind)}</span>
              <Link className="flex-1 min-w-0 break-words underline" to={row.url}>
                {row.label}
              </Link>
              {row.kind === "deal" && row.amountCents != null && (
                <span className="col-start-2 row-start-2">
                  {new Intl.NumberFormat(i18n.language, {
                    style: "currency",
                    currency: row.currency,
                  }).format(row.amountCents / 100)}
                </span>
              )}
              <span>{t("crm.inquiry." + row.status, { defaultValue: row.status })}</span>
              <time className="col-start-3 row-start-2 text-right text-muted-foreground">
                {new Date(row.createdAt).toLocaleDateString(i18n.language)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
