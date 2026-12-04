import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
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
  Badge,
} from "@corely/ui";
import type { CrmImportJob } from "@corely/contracts";
import { crmImportsApi } from "@corely/web-shared/lib/crm-imports-api";
import { useCrmImports, importDestinationRoute } from "../hooks/use-crm-imports";
import { activeImportStatuses, ImportError } from "./crm-import-ui";

export function CrmImportRows({ job }: { job: CrmImportJob }) {
  const { t } = useTranslation();
  const { key } = useCrmImports();
  const [offset, setOffset] = useState(0);
  const query = useQuery({
    queryKey: key(job.id, "rows", job.version, offset, job.updatedAt),
    queryFn: () => crmImportsApi.rows(job.id, offset),
    meta: { persist: false },
    refetchInterval: (query) =>
      query.state.status === "error" ? false : activeImportStatuses.has(job.status) ? 2000 : false,
  });
  return (
    <section aria-labelledby="import-rows-title" className="min-w-0 space-y-4">
      <h2 id="import-rows-title" className="text-h2">
        {t("crm.imports.rows")}
      </h2>
      {query.isError ? (
        <ImportError error={query.error} retry={() => void query.refetch()} />
      ) : (
        <div className="rounded-lg border border-border bg-card">
          <Table className="[&_tr]:border-border">
            <TableHeader>
              <TableRow>
                <TableHead>{t("crm.imports.row")}</TableHead>
                <TableHead>{t("crm.imports.outcome")}</TableHead>
                <TableHead>{t("crm.imports.record")}</TableHead>
                <TableHead>{t("crm.imports.messages")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {query.isPending ? (
                <TableLoadingSkeleton columns={4} label={t("common.loading")} />
              ) : (
                query.data?.items.map((row) => (
                  <TableRow key={row.index}>
                    <TableCell>{row.index + 2}</TableCell>
                    <TableCell>
                      <Badge
                        className="text-foreground"
                        variant={
                          row.status === "ERROR"
                            ? "danger"
                            : row.status === "PREVIEW"
                              ? "outline"
                              : "muted"
                        }
                      >
                        {t("crm.imports.rowStates." + row.status)}
                      </Badge>
                      {row.status === "PREVIEW" && (
                        <p className="mt-1 text-xs">{t("crm.imports.rowActions." + row.action)}</p>
                      )}
                    </TableCell>
                    <TableCell className="max-w-64 break-words">
                      {String(
                        row.values.displayName ?? row.values.title ?? row.values.email ?? "—"
                      )}
                      {row.recordId && (
                        <Link
                          className="block text-accent underline"
                          to={importDestinationRoute(job.destination, row.recordId)}
                        >
                          {t("crm.imports.open")}
                        </Link>
                      )}
                    </TableCell>
                    <TableCell className="min-w-48 max-w-xl whitespace-normal">
                      <ul className="space-y-1 text-sm">
                        {row.errors.map((error, index) => (
                          <li key={index} className="text-foreground break-words">
                            {error.field}: {error.message}
                          </li>
                        ))}
                        {row.warnings.map((warning, index) => (
                          <li key={index} className="text-muted-foreground break-words">
                            {warning}
                          </li>
                        ))}
                      </ul>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          {!query.isPending && !query.data?.items.length && (
            <EmptyState title={t("crm.imports.noRows")} />
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          disabled={!offset || query.isPending}
          onClick={() => setOffset(Math.max(0, offset - 50))}
        >
          {t("crm.imports.previous")}
        </Button>
        <span className="text-sm text-muted-foreground">
          {t("crm.imports.pageRows", {
            from: offset + 1,
            to: offset + (query.data?.items.length ?? 0),
          })}
        </span>
        <Button
          variant="outline"
          disabled={query.data?.nextOffset == null || query.isPending}
          onClick={() => setOffset(query.data?.nextOffset ?? offset)}
        >
          {t("crm.imports.next")}
        </Button>
      </div>
    </section>
  );
}
