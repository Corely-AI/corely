import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Upload } from "lucide-react";
import {
  Button,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableLoadingSkeleton,
} from "@corely/ui";
import { CrudListPageLayout, CrudRowActions } from "@corely/web-shared/shared/crud";
import { crmImportsApi } from "@corely/web-shared/lib/crm-imports-api";
import { useCrmImports } from "../hooks/use-crm-imports";
import { ImportGuard, ImportError, ImportStatus } from "../components/crm-import-ui";

export default function CrmImportsPage() {
  return (
    <ImportGuard>
      <ImportsList />
    </ImportGuard>
  );
}
function ImportsList() {
  const { t, i18n } = useTranslation();
  const { key, destinations } = useCrmImports();
  const query = useQuery({
    queryKey: key("list"),
    queryFn: crmImportsApi.list,
    meta: { persist: false },
    refetchInterval: (query) => (query.state.status === "error" ? false : 5000),
  });
  const action =
    destinations.length > 0 ? (
      <Button asChild variant="accent">
        <Link to="/crm/imports/new">
          <Upload className="size-4" />
          {t("crm.imports.new")}
        </Link>
      </Button>
    ) : undefined;
  return (
    <CrudListPageLayout
      title={t("crm.imports.title")}
      subtitle={t("crm.imports.retention")}
      primaryAction={action}
    >
      {query.isError ? (
        <ImportError error={query.error} retry={() => void query.refetch()} />
      ) : !query.isPending && !query.data?.items.length ? (
        <EmptyState
          icon={Upload}
          title={t("crm.imports.empty")}
          description={t("crm.imports.emptyHelp")}
          action={action}
        />
      ) : (
        <Table className="[&_tr]:border-border">
          <TableHeader>
            <TableRow>
              <TableHead>{t("crm.imports.file")}</TableHead>
              <TableHead className="hidden sm:table-cell">{t("crm.imports.destination")}</TableHead>
              <TableHead>{t("crm.imports.state")}</TableHead>
              <TableHead className="hidden md:table-cell">{t("crm.imports.created")}</TableHead>
              <TableHead className="text-right">{t("crm.imports.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="[&_tr>td:nth-child(2)]:hidden sm:[&_tr>td:nth-child(2)]:table-cell [&_tr>td:nth-child(4)]:hidden md:[&_tr>td:nth-child(4)]:table-cell">
            {query.isPending ? (
              <TableLoadingSkeleton columns={5} label={t("common.loading")} />
            ) : (
              query.data?.items.map((job) => (
                <TableRow key={job.id}>
                  <TableCell className="max-w-64 break-words">
                    <Link
                      className="font-medium underline-offset-4 hover:underline focus-visible:outline-ring"
                      to={"/crm/imports/" + job.id}
                    >
                      {job.fileName || t("crm.imports.expiredFile")}
                    </Link>
                    <p className="mt-1 text-xs text-muted-foreground sm:hidden">
                      {t("crm.imports.destinations." + job.destination)}
                    </p>
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    {t("crm.imports.destinations." + job.destination)}
                  </TableCell>
                  <TableCell>
                    <ImportStatus status={job.status} />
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
                        href: "/crm/imports/" + job.id,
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
