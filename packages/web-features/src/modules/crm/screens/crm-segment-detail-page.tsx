import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Send } from "lucide-react";
import { normalizeError } from "@corely/api-client";
import { Button, LoadingSkeleton } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import { crmAudienceApi } from "@corely/web-shared/lib/crm-audience-api";
import { useCrmAudience } from "../hooks/use-crm-audience";
import {
  CrmAudienceGuard,
  CrmAudienceSummaryView,
  CrmContactFilterSummary,
} from "../components/crm-audience-ui";
import { ImportError } from "../components/crm-import-ui";

export default function CrmSegmentDetailPage() {
  return (
    <CrmAudienceGuard allow={(audience) => audience.readContacts} denied="crm.segments.denied">
      <SegmentDetail />
    </CrmAudienceGuard>
  );
}

function SegmentDetail() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const { key, canBatch } = useCrmAudience();
  const query = useQuery({
    queryKey: key("segments", id),
    queryFn: () => crmAudienceApi.segment(id),
    meta: { persist: false },
  });
  const back = { to: "/crm/segments", label: t("crm.segments.title") };
  if (query.isPending) {
    return (
      <PageLayout>
        <LoadingSkeleton variant="detail" withHeading label={t("common.loading")} />
      </PageLayout>
    );
  }
  if (query.isError) {
    return (
      <PageLayout>
        <PageHeader title={t("crm.segments.title")} back={back} />
        {normalizeError(query.error).status === 404 ? (
          <p role="alert">{t("crm.segments.notFound")}</p>
        ) : (
          <ImportError error={query.error} retry={() => void query.refetch()} />
        )}
      </PageLayout>
    );
  }
  const segment = query.data;
  return (
    <PageLayout>
      <PageHeader
        title={segment.name}
        subtitle={segment.description ?? undefined}
        back={back}
        actions={
          canBatch && (
            <Button asChild variant="accent">
              <Link to={"/crm/mail-batches/new?segmentId=" + encodeURIComponent(segment.id)}>
                <Send className="size-4" aria-hidden="true" />
                {t("crm.mailBatches.newFromSegment")}
              </Link>
            </Button>
          )
        }
      />
      <section className="space-y-3" aria-labelledby="segment-audience">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="segment-audience" className="text-lg font-semibold">
            {t("crm.audience.summary.title")}
          </h2>
          <Button
            variant="outline"
            size="sm"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {t(query.isFetching ? "common.loading" : "crm.audience.refresh")}
          </Button>
        </div>
        <CrmAudienceSummaryView audience={segment.audience} />
        <p className="text-sm text-muted-foreground">{t("crm.audience.summary.help")}</p>
      </section>
      <section className="space-y-3 rounded-lg border bg-card p-5" aria-labelledby="segment-filter">
        <h2 id="segment-filter" className="text-lg font-semibold">
          {t("crm.segments.filter")}
        </h2>
        <CrmContactFilterSummary filter={segment.filter} />
      </section>
    </PageLayout>
  );
}
