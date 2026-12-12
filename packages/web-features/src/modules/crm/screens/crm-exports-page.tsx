import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Download } from "lucide-react";
import { DealTableStateSchema, type CrmRecordKind } from "@corely/contracts";
import {
  EmptyState,
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableCell,
  TableRow,
  TableLoadingSkeleton,
} from "@corely/ui";
import { CrudListPageLayout, CrudRowActions } from "@corely/web-shared/shared/crud";
import { crmExportsApi } from "@corely/web-shared/lib/crm-exports-api";
import { useCrmExports } from "../hooks/use-crm-exports";
import { ExportGuard, ExportStatus } from "../components/crm-export-ui";
import { ImportError } from "../components/crm-import-ui";
import { CrmExportDialog, type CrmExportSource } from "../components/crm-export-dialog";
import { CrmSelect } from "../components/crm-select";
export default function CrmExportsPage() {
  return (
    <ExportGuard>
      <ExportsList />
    </ExportGuard>
  );
}
function ExportsList() {
  const { t, i18n } = useTranslation();
  const { key, objects } = useCrmExports();
  const [chosen, setChosen] = useState<CrmRecordKind>("DEALS");
  const object = objects.includes(chosen) ? chosen : (objects[0] ?? "DEALS");
  const source: CrmExportSource =
    object === "DEALS"
      ? { object, source: { mode: "CURRENT", state: DealTableStateSchema.parse({}) } }
      : object === "LEADS"
        ? { object, filter: {} }
        : { object, filter: { includeArchived: false } };
  const query = useQuery({
    queryKey: key("list"),
    queryFn: crmExportsApi.list,
    meta: { persist: false },
    refetchInterval: (query) => (query.state.status === "error" ? false : 5000),
  });
  const action = <CrmExportDialog key={object} source={source} primary />;
  return (
    <CrudListPageLayout
      title={t("crm.exports.title")}
      subtitle={t("crm.exports.retention")}
      primaryAction={action}
      toolbar={
        <div className="w-full space-y-2 sm:max-w-sm">
          <label className="text-sm font-medium" htmlFor="export-object">
            {t("crm.exports.object")}
          </label>
          <CrmSelect
            id="export-object"
            className="w-full"
            value={object}
            onValueChange={(value) => {
              if (objects.some((option) => option === value)) {
                setChosen(value as CrmRecordKind);
              }
            }}
            options={objects.map((value) => ({
              value,
              label: t("crm.imports.destinations." + value),
            }))}
          />
          <p className="text-xs text-muted-foreground">{t("crm.exports.queryHint")}</p>
        </div>
      }
    >
      {query.isError ? (
        <ImportError error={query.error} retry={() => void query.refetch()} />
      ) : !query.isPending && !query.data?.items.length ? (
        <EmptyState
          icon={Download}
          title={t("crm.exports.empty")}
          description={t("crm.exports.emptyHelp")}
          action={action}
        />
      ) : (
        <Table>
          <caption className="sr-only">{t("crm.exports.title")}</caption>
          <TableHeader>
            <TableRow>
              <TableHead>{t("crm.exports.object")}</TableHead>
              <TableHead>{t("crm.imports.state")}</TableHead>
              <TableHead className="hidden md:table-cell">{t("crm.imports.created")}</TableHead>
              <TableHead className="text-right">{t("common.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="[&_tr>td:nth-child(3)]:hidden md:[&_tr>td:nth-child(3)]:table-cell">
            {query.isPending ? (
              <TableLoadingSkeleton columns={4} label={t("common.loading")} />
            ) : (
              query.data?.items.map((job) => (
                <TableRow key={job.id}>
                  <TableCell>
                    <Link
                      className="font-medium underline-offset-4 hover:underline focus-visible:outline-ring"
                      to={"/crm/exports/" + job.id}
                    >
                      {t("crm.imports.destinations." + job.object)}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <ExportStatus status={job.status} />
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    {new Intl.DateTimeFormat(i18n.language, {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }).format(new Date(job.createdAt))}
                  </TableCell>
                  <TableCell>
                    <CrudRowActions
                      primaryAction={{
                        label: t("crm.imports.open"),
                        href: "/crm/exports/" + job.id,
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
