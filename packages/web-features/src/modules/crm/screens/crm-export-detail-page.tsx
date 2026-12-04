import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Card, CardContent, CardHeader, CardTitle, LoadingSkeleton } from "@corely/ui";
import { ConfirmDeleteDialog } from "@corely/web-shared/shared/crud";
import { crmExportsApi } from "@corely/web-shared/lib/crm-exports-api";
import type { CrmExportJob } from "@corely/contracts";
import { useCrmExports } from "../hooks/use-crm-exports";
import { ExportGuard, ExportStatus } from "../components/crm-export-ui";
import { ImportError } from "../components/crm-import-ui";
export default function CrmExportDetailPage() {
  const { id = "" } = useParams();
  return (
    <ExportGuard>
      <ExportDetail key={id} id={id} />
    </ExportGuard>
  );
}
function ExportDetail({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const { key } = useCrmExports();
  const query = useQuery({
    queryKey: key("detail", id),
    queryFn: () => crmExportsApi.get(id),
    meta: { persist: false },
    refetchInterval: (query) =>
      query.state.status === "error"
        ? false
        : ["QUEUED", "COMPLETED", "BLOCKED"].includes(query.state.data?.status ?? "")
          ? 3000
          : false,
  });
  if (query.isPending)
    {return <LoadingSkeleton className="p-6" variant="detail" label={t("common.loading")} />;}
  if (query.isError)
    {return (
      <div className="p-6">
        <ImportError error={query.error} retry={() => void query.refetch()} />
      </div>
    );}
  const job = query.data;
  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 space-y-2">
          <h1 className="break-words text-h1">
            {t("crm.exports.detail", { object: t("crm.imports.destinations." + job.object) })}
          </h1>
          <ExportStatus status={job.status} />
        </div>
        <Button asChild variant="outline">
          <Link to="/crm/exports">{t("crm.exports.back")}</Link>
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("crm.exports.retention")}</p>
      {job.reason && (
        <p role="alert" className="rounded-lg border border-warning bg-warning-muted p-4 text-sm">
          {t("crm.exports.reason." + job.reason)}
        </p>
      )}
      {job.status === "QUEUED" && (
        <p role="status" className="text-sm">
          {t("crm.exports.queued")}
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle>{t("crm.exports.summary")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid gap-4 sm:grid-cols-3">
            <div>
              <dt className="text-sm text-muted-foreground">{t("crm.exports.rows")}</dt>
              <dd>
                {job.rowCount === null
                  ? "—"
                  : new Intl.NumberFormat(i18n.language).format(job.rowCount)}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">{t("crm.exports.size")}</dt>
              <dd>
                {job.byteCount === null
                  ? "—"
                  : new Intl.NumberFormat(i18n.language).format(job.byteCount) + " B"}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">{t("crm.exports.expires")}</dt>
              <dd>
                {new Intl.DateTimeFormat(i18n.language, {
                  dateStyle: "medium",
                  timeStyle: "short",
                }).format(new Date(job.expiresAt))}
              </dd>
            </div>
          </dl>
          {job.query && (
            <div>
              <h2 className="text-sm font-medium">{t("crm.exports.fields")}</h2>
              <p className="mt-1 break-words text-sm text-muted-foreground">
                {job.query.fields.map((field) => t("crm.exports.field." + field)).join(", ")}
              </p>
            </div>
          )}
        </CardContent>
      </Card>
      <ExportActions job={job} />
    </div>
  );
}
function ExportActions({ job }: { job: CrmExportJob }) {
  const { t } = useTranslation();
  const { key } = useCrmExports();
  const client = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const keys = useRef(new Map<string, string>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const mutation = useMutation({
    mutationFn: async (action: "resume" | "cancel" | "download") => {
      if (action === "download") {
        const blob = await crmExportsApi.download(job.id);
        if (!mounted.current) {return;}
        const url = URL.createObjectURL(blob);
        try {
          const anchor = document.createElement("a");
          anchor.href = url;
          anchor.download = "crm-" + job.object.toLowerCase() + "-export.csv";
          anchor.click();
        } finally {
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
        return;
      }
      let requestKey = keys.current.get(action);
      if (!requestKey) {
        requestKey = crypto.randomUUID();
        keys.current.set(action, requestKey);
      }
      await crmExportsApi[action](job.id, requestKey);
      keys.current.delete(action);
    },
    onSuccess: async () => {
      setConfirm(false);
      await client.invalidateQueries({ queryKey: key() });
    },
    onError: async () => {
      await client.invalidateQueries({ queryKey: key() });
    },
  });
  const active =
    !["CANCELED", "EXPIRED"].includes(job.status) && Date.parse(job.expiresAt) > Date.now();
  const retry =
    active &&
    ((job.status === "BLOCKED" && job.reason !== "QUERY_CHANGED") ||
      (job.status === "QUEUED" && Date.now() - Date.parse(job.updatedAt) >= 30000));
  return (
    <div className="space-y-4">
      {mutation.isError && !(mutation.variables === "download" && job.reason) && (
        <ImportError error={mutation.error} />
      )}
      <div className="flex flex-wrap gap-3">
        {active && job.canDownload && (
          <Button
            variant="accent"
            disabled={mutation.isPending}
            onClick={() => mutation.mutate("download")}
          >
            {t("crm.exports.download")}
          </Button>
        )}
        {retry && (
          <Button
            variant="outline"
            disabled={mutation.isPending}
            onClick={() => mutation.mutate("resume")}
          >
            {t("common.retry")}
          </Button>
        )}
        {active && (
          <ConfirmDeleteDialog
            open={confirm}
            onOpenChange={setConfirm}
            title={t("crm.exports.removeTitle")}
            description={t("crm.exports.removeHelp")}
            confirmLabel={t("crm.exports.remove")}
            cancelLabel={t("common.cancel")}
            isLoading={mutation.isPending}
            onConfirm={() => mutation.mutate("cancel")}
            trigger={
              <Button variant="outline" disabled={mutation.isPending}>
                {t("crm.exports.remove")}
              </Button>
            }
          />
        )}
      </div>
    </div>
  );
}
