import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Plus, Send } from "lucide-react";
import {
  Button,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableLoadingSkeleton,
  TableRow,
} from "@corely/ui";
import { CrudListPageLayout, CrudRowActions } from "@corely/web-shared/shared/crud";
import { crmMailBatchesApi } from "@corely/web-shared/lib/crm-mail-batches-api";
import { useCrmAudience } from "../hooks/use-crm-audience";
import {
  activeBatchStatuses,
  CrmAudienceGuard,
  CrmMailBatchStatusBadge,
  useFormatDate,
} from "../components/crm-audience-ui";
import { ImportError } from "../components/crm-import-ui";

export default function CrmMailBatchesPage() {
  return (
    <CrmAudienceGuard allow={(audience) => audience.canBatch} denied="crm.mailBatches.denied">
      <BatchList />
    </CrmAudienceGuard>
  );
}

function BatchList() {
  const { t, i18n } = useTranslation();
  const formatDate = useFormatDate();
  const format = new Intl.NumberFormat(i18n.language);
  const { key } = useCrmAudience();
  const query = useQuery({
    queryKey: key("mail-batches"),
    queryFn: crmMailBatchesApi.list,
    meta: { persist: false },
    refetchInterval: (state) =>
      state.state.data?.items.some((batch) => activeBatchStatuses.has(batch.status)) ? 5000 : false,
  });
  const action = (
    <Button asChild variant="accent">
      <Link to="/crm/mail-batches/new">
        <Plus className="size-4" aria-hidden="true" />
        {t("crm.mailBatches.new")}
      </Link>
    </Button>
  );
  const items = query.data?.items ?? [];
  return (
    <CrudListPageLayout
      title={t("crm.mailBatches.title")}
      subtitle={t("crm.mailBatches.subtitle")}
      primaryAction={action}
    >
      {query.isError ? (
        <div className="p-4">
          <ImportError error={query.error} retry={() => void query.refetch()} />
        </div>
      ) : !query.isPending && items.length === 0 ? (
        <EmptyState
          icon={Send}
          title={t("crm.mailBatches.empty")}
          description={t("crm.mailBatches.emptyHelp")}
          action={action}
        />
      ) : (
        <Table>
          <caption className="sr-only">{t("crm.mailBatches.title")}</caption>
          <TableHeader>
            <TableRow>
              <TableHead>{t("common.subject")}</TableHead>
              <TableHead>{t("common.status")}</TableHead>
              <TableHead className="hidden md:table-cell">{t("crm.mailBatches.segment")}</TableHead>
              <TableHead className="hidden text-right sm:table-cell">
                {t("crm.mailBatches.processed")}
              </TableHead>
              <TableHead className="hidden lg:table-cell">{t("common.created")}</TableHead>
              <TableHead className="text-right">{t("common.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="[&_tr>td:nth-child(3)]:hidden md:[&_tr>td:nth-child(3)]:table-cell [&_tr>td:nth-child(4)]:hidden sm:[&_tr>td:nth-child(4)]:table-cell [&_tr>td:nth-child(5)]:hidden lg:[&_tr>td:nth-child(5)]:table-cell">
            {query.isPending ? (
              <TableLoadingSkeleton columns={6} label={t("common.loading")} />
            ) : (
              items.map((batch) => (
                <TableRow key={batch.id}>
                  <TableCell className="max-w-64 break-words">
                    <Link
                      className="font-medium underline-offset-4 hover:underline focus-visible:outline-ring"
                      to={"/crm/mail-batches/" + encodeURIComponent(batch.id)}
                    >
                      {batch.subject}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <CrmMailBatchStatusBadge status={batch.status} />
                  </TableCell>
                  <TableCell className="hidden max-w-56 break-words md:table-cell">
                    {batch.segmentName ?? "—"}
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">
                    {batch.counts.recipients
                      ? t("crm.mailBatches.doneOf", {
                          done: format.format(batch.counts.recipients - batch.counts.pending),
                          total: format.format(batch.counts.recipients),
                        })
                      : "—"}
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">
                    {formatDate(batch.createdAt)}
                  </TableCell>
                  <TableCell>
                    <CrudRowActions
                      primaryAction={{
                        label: t(
                          batch.status === "DRAFT"
                            ? "crm.mailBatches.review"
                            : "crm.mailBatches.report"
                        ),
                        href: "/crm/mail-batches/" + encodeURIComponent(batch.id),
                      }}
                    />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      )}
    </CrudListPageLayout>
  );
}
