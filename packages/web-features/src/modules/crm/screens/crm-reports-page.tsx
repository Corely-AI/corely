import { useState } from "react";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ListChecks } from "lucide-react";
import { CrmReportQuerySchema, type CrmReportQuery } from "@corely/contracts";
import { Button, Input, Label, EmptyState, LoadingSkeleton, Card, CardContent } from "@corely/ui";
import { CrudListPageLayout } from "@corely/web-shared/shared/crud";
import { hasPermission } from "@corely/web-shared/shared/lib/permissions";
import { crmReportsApi } from "@corely/web-shared/lib/crm-reports-api";
import { useCrmSearchScope } from "../hooks/use-crm-favorites";
import { useDealPipelines } from "../hooks/use-deal-pipeline";
import { ImportSelect, ImportError } from "../components/crm-import-ui";
import { CrmReportMetrics, CrmReportLoading } from "../components/crm-report-metrics";
import { CrmFollowUpReview } from "../components/crm-follow-up-review";
import { CrmFollowUpRuleSettings } from "../components/crm-follow-up-rule";
export default function CrmReportsPage() {
  const { t } = useTranslation(),
    { key, permissions } = useCrmSearchScope();
  if (permissions.isPending) {
    return <LoadingSkeleton className="p-6" variant="detail" label={t("common.loading")} />;
  }
  if (permissions.isError) {
    return <ImportError error={permissions.error} retry={() => void permissions.refetch()} />;
  }
  if (
    !["crm.reports.read", "crm.deals.read", "crm.activities.read"].every((grant) =>
      hasPermission(permissions.data?.permissions, grant)
    )
  ) {
    return (
      <p role="alert" className="p-6">
        {t("crm.reports.denied")}
      </p>
    );
  }
  return <ReportContent key={JSON.stringify(key())} />;
}
function ReportContent() {
  const { t, i18n } = useTranslation(),
    { key, permissions } = useCrmSearchScope(),
    pipelines = useDealPipelines(),
    { user } = useAuth();
  const today = new Date().toISOString().slice(0, 10),
    start = today.slice(0, 8) + "01";
  const [pipelineId, setPipeline] = useState("default"),
    [from, setFrom] = useState(start),
    [to, setTo] = useState(today);
  const [ownerUserId, setOwner] = useState(""),
    [invalid, setInvalid] = useState(false);
  const makeQuery = () =>
    CrmReportQuerySchema.safeParse({
      pipelineId,
      from: from + "T00:00:00.000Z",
      to: Number.isFinite(Date.parse(to))
        ? new Date(Date.parse(to + "T00:00:00.000Z") + 86400000).toISOString()
        : "",
      ...(ownerUserId.trim() ? { ownerUserId: ownerUserId.trim() } : {}),
    });
  const [filter, setFilter] = useState<CrmReportQuery>(() => ({
    pipelineId: "default",
    from: start + "T00:00:00.000Z",
    to: new Date(Date.parse(today) + 86400000).toISOString(),
  }));
  const [review, setReview] = useState<string>();
  const query = useQuery({
    queryKey: key("operational-report", filter),
    queryFn: ({ signal }) => crmReportsApi.report(filter, signal),
    meta: { persist: false },
  });
  const manage = hasPermission(permissions.data?.permissions, "crm.activities.manage");
  const rule = manage && hasPermission(permissions.data?.permissions, "crm.automations.manage");
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" });
  return (
    <CrudListPageLayout
      title={t("crm.reports.title")}
      subtitle={t("crm.reports.help")}
      primaryAction={
        <Button variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          {t("crm.reports.refresh")}
        </Button>
      }
    >
      <div className="space-y-6 p-4 sm:p-6">
        <form
          className="grid items-end gap-4 sm:grid-cols-2 xl:grid-cols-5"
          onSubmit={(event) => {
            event.preventDefault();
            const result = makeQuery();
            setInvalid(!result.success);
            if (result.success) {
              setFilter(result.data);
            }
          }}
        >
          <ImportSelect
            id="report-pipeline"
            label={t("crm.reports.pipeline")}
            value={pipelineId}
            onChange={setPipeline}
            options={(pipelines.data ?? [])
              .filter((item) => !item.isArchived)
              .map((item) => ({ value: item.id, label: item.name }))}
          />
          <div className="space-y-2">
            <Label htmlFor="report-from">{t("crm.reports.from")}</Label>
            <Input
              className="[color-scheme:light] dark:[color-scheme:dark]"
              id="report-from"
              type="date"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              required
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="report-to">{t("crm.reports.to")}</Label>
            <Input
              className="[color-scheme:light] dark:[color-scheme:dark]"
              id="report-to"
              type="date"
              value={to}
              onChange={(event) => setTo(event.target.value)}
              required
            />
          </div>
          <ImportSelect
            id="report-owner"
            label={t("crm.reports.owner")}
            value={ownerUserId}
            onChange={setOwner}
            options={[
              { value: "", label: t("crm.reports.allOwners") },
              ...(user?.userId ? [{ value: user.userId, label: t("crm.reports.myDeals") }] : []),
            ]}
          />
          <Button type="submit" variant="accent">
            {t("crm.reports.filter")}
          </Button>
        </form>
        {invalid && (
          <p role="alert" className="text-sm text-danger">
            {t("crm.reports.invalidRange")}
          </p>
        )}
        {pipelines.isError && (
          <ImportError error={pipelines.error} retry={() => void pipelines.refetch()} />
        )}
        <p className="text-xs text-muted-foreground">{t("crm.reports.windowHelp")}</p>
        {query.isPending ? (
          <CrmReportLoading />
        ) : query.isError ? (
          <ImportError error={query.error} retry={() => void query.refetch()} />
        ) : (
          query.data && (
            <>
              <p className="text-xs text-muted-foreground" role="status">
                {t("crm.reports.retrieved", {
                  date: date.format(new Date(query.data.retrievedAt)),
                  pipeline: query.data.pipelineName,
                })}
              </p>
              <CrmReportMetrics report={query.data} />
              <section className="space-y-4" aria-labelledby="report-inactive">
                <h2 id="report-inactive" className="text-lg font-semibold">
                  {t("crm.reports.inactive")}
                </h2>
                <p className="text-sm text-muted-foreground">{t("crm.reports.inactiveHelp")}</p>
                {!query.data.inactiveDeals.length ? (
                  <EmptyState icon={ListChecks} title={t("crm.reports.noInactive")} />
                ) : (
                  query.data.inactiveDeals.map((deal) => (
                    <Card key={deal.dealId}>
                      <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
                        <div className="min-w-0 flex-1">
                          <Link
                            className="break-words font-medium underline-offset-4 hover:underline focus-visible:outline-ring"
                            to={deal.path}
                          >
                            {deal.title}
                          </Link>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {t("crm.reports.lastRecorded", {
                              date: date.format(new Date(deal.lastRecordedAt)),
                            })}
                          </p>
                        </div>
                        {manage && (
                          <Button variant="outline" onClick={() => setReview(deal.dealId)}>
                            {t("crm.reports.review")}
                          </Button>
                        )}
                      </CardContent>
                    </Card>
                  ))
                )}
                {query.data.hasMoreInactive && (
                  <p className="text-sm text-muted-foreground">{t("crm.reports.moreInactive")}</p>
                )}
              </section>
            </>
          )
        )}
        {rule && <CrmFollowUpRuleSettings />}
      </div>
      {review && (
        <CrmFollowUpReview
          dealId={review}
          close={() => setReview(undefined)}
          refresh={() => {
            void query.refetch();
          }}
        />
      )}
    </CrudListPageLayout>
  );
}
