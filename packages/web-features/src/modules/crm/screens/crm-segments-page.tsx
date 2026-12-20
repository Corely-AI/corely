import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ListFilter } from "lucide-react";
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
import { crmAudienceApi } from "@corely/web-shared/lib/crm-audience-api";
import { useCrmAudience } from "../hooks/use-crm-audience";
import { CrmAudienceGuard } from "../components/crm-audience-ui";
import { ImportError } from "../components/crm-import-ui";

export default function CrmSegmentsPage() {
  return (
    <CrmAudienceGuard allow={(audience) => audience.readContacts} denied="crm.segments.denied">
      <SegmentList />
    </CrmAudienceGuard>
  );
}

function SegmentList() {
  const { t, i18n } = useTranslation();
  const { key, canBatch } = useCrmAudience();
  const format = new Intl.NumberFormat(i18n.language);
  const query = useQuery({
    queryKey: key("segments"),
    queryFn: crmAudienceApi.segments,
    meta: { persist: false },
  });
  const action = (
    <Button asChild variant="accent">
      <Link to="/crm/contacts">
        <ListFilter className="size-4" aria-hidden="true" />
        {t("crm.segments.new")}
      </Link>
    </Button>
  );
  const items = query.data?.items ?? [];
  return (
    <CrudListPageLayout
      title={t("crm.segments.title")}
      subtitle={t("crm.segments.subtitle")}
      primaryAction={action}
    >
      {query.isError ? (
        <div className="p-4">
          <ImportError error={query.error} retry={() => void query.refetch()} />
        </div>
      ) : !query.isPending && items.length === 0 ? (
        <EmptyState
          icon={ListFilter}
          title={t("crm.segments.empty")}
          description={t("crm.segments.emptyHelp")}
          action={action}
        />
      ) : (
        <Table>
          <caption className="sr-only">{t("crm.segments.title")}</caption>
          <TableHeader>
            <TableRow>
              <TableHead>{t("crm.segments.name")}</TableHead>
              <TableHead className="hidden md:table-cell">
                {t("crm.segments.description")}
              </TableHead>
              <TableHead className="text-right">{t("crm.segments.contacts")}</TableHead>
              <TableHead className="text-right">{t("common.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="[&_tr>td:nth-child(2)]:hidden md:[&_tr>td:nth-child(2)]:table-cell">
            {query.isPending ? (
              <TableLoadingSkeleton columns={4} label={t("common.loading")} />
            ) : (
              items.map((segment) => (
                <TableRow key={segment.id}>
                  <TableCell className="max-w-56 break-words">
                    <Link
                      className="font-medium underline-offset-4 hover:underline focus-visible:outline-ring"
                      to={"/crm/segments/" + encodeURIComponent(segment.id)}
                    >
                      {segment.name}
                    </Link>
                  </TableCell>
                  <TableCell className="hidden max-w-80 break-words text-muted-foreground md:table-cell">
                    {segment.description || "—"}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {format.format(segment.count)}
                  </TableCell>
                  <TableCell>
                    <CrudRowActions
                      primaryAction={{
                        label: t("crm.directory.open"),
                        href: "/crm/segments/" + encodeURIComponent(segment.id),
                      }}
                      secondaryActions={
                        canBatch
                          ? [
                              {
                                label: t("crm.mailBatches.newFromSegment"),
                                href:
                                  "/crm/mail-batches/new?segmentId=" +
                                  encodeURIComponent(segment.id),
                              },
                            ]
                          : []
                      }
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
