import { useState, useEffect } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Button,
  Checkbox,
  Label,
  LoadingSkeleton,
  Progress,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@corely/ui";
import type { CrmImportJob } from "@corely/contracts";
import { crmImportsApi } from "@corely/web-shared/lib/crm-imports-api";
import { useCrmImports } from "../hooks/use-crm-imports";
import {
  ImportGuard,
  ImportError,
  ImportStatus,
  activeImportStatuses,
  useImportRequestKey,
} from "../components/crm-import-ui";
import { CrmImportMappingForm } from "../components/crm-import-mapping";
import { CrmImportRows } from "../components/crm-import-rows";

export default function CrmImportDetailPage() {
  const { id = "" } = useParams();
  return (
    <ImportGuard>
      <ImportDetail key={id} id={id} />
    </ImportGuard>
  );
}
function ImportDetail({ id }: { id: string }) {
  const { t, i18n } = useTranslation();
  const { key, destinations } = useCrmImports();
  const client = useQueryClient();
  const [editing, setEditing] = useState(false);
  const query = useQuery({
    queryKey: key(id),
    queryFn: () => crmImportsApi.get(id),
    meta: { persist: false },
    refetchInterval: (query) =>
      query.state.status === "error"
        ? false
        : activeImportStatuses.has(query.state.data?.status ?? "") ||
            query.state.data?.status === "BLOCKED"
          ? 2000
          : false,
  });
  const accept = (job: CrmImportJob) => {
    client.setQueryData(key(id), job);
    void client.invalidateQueries({ queryKey: key("list") });
    setEditing(false);
  };
  useEffect(() => {
    setEditing(false);
  }, [id]);
  if (query.isPending) {
    return (
      <LoadingSkeleton className="p-6" variant="detail" withHeading label={t("common.loading")} />
    );
  }
  if (query.isError) {
    return (
      <div className="p-6">
        <ImportError error={query.error} retry={() => void query.refetch()} />
      </div>
    );
  }
  const job = query.data,
    canExecute = destinations.includes(job.destination);
  const expired = job.status === "EXPIRED",
    busy = activeImportStatuses.has(job.status),
    canMap = canExecute && ["UPLOADED", "READY"].includes(job.status) && job.version < 5;
  return (
    <div className="mx-auto max-w-6xl min-w-0 space-y-6 p-4 sm:p-6 lg:p-8">
      <Button asChild variant="ghost">
        <Link to="/crm/imports">{t("crm.imports.back")}</Link>
      </Button>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-h1 break-words">{job.fileName || t("crm.imports.expiredFile")}</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {t("crm.imports.destinations." + job.destination)}
          </p>
        </div>
        <ImportStatus status={job.status} />
      </div>
      <p className="text-sm text-muted-foreground">
        {t(expired ? "crm.imports.expiredHelp" : "crm.imports.expires", {
          at: new Intl.DateTimeFormat(i18n.language, {
            dateStyle: "medium",
            timeStyle: "short",
          }).format(new Date(job.expiresAt)),
        })}
      </p>
      {!expired && (
        <>
          <section
            aria-label={t("crm.imports.progress")}
            className="rounded-lg border border-border bg-card p-4 sm:p-6 space-y-4"
          >
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
              {Object.entries(job.counts).map(([name, value]) => (
                <div key={name}>
                  <dt className="text-sm text-muted-foreground">
                    {t(
                      "crm.imports." +
                        (["READY", "PREVIEW_QUEUED", "PREVIEWING"].includes(job.status) &&
                        ["created", "updated", "skipped"].includes(name)
                          ? "plannedCounts."
                          : "counts.") +
                        name
                    )}
                  </dt>
                  <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            {busy && (
              <>
                <Progress
                  aria-label={t("crm.imports.progress")}
                  value={job.counts.total ? (100 * job.counts.processed) / job.counts.total : 0}
                />
                <p role="status" className="text-sm text-muted-foreground">
                  {t("crm.imports.background")}
                </p>
              </>
            )}
          </section>
          {job.error && (
            <p
              role="alert"
              className="rounded-lg border border-warning/40 bg-warning-muted p-4 text-sm break-words"
            >
              {job.error}
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            {t(
              job.status === "READY"
                ? "crm.imports.previewHelp"
                : job.status === "PARTIAL"
                  ? "crm.imports.partialHelp"
                  : "crm.imports.applyHelp"
            )}
          </p>
          <ImportActions
            key={job.id + ":" + job.version + ":" + job.previewToken}
            job={job}
            canExecute={canExecute}
            onSaved={accept}
          />
          {canMap && job.status === "READY" && !editing && (
            <Button variant="outline" onClick={() => setEditing(true)}>
              {t("crm.imports.editMapping")}
            </Button>
          )}
          {canMap && (job.status === "UPLOADED" || editing) && (
            <CrmImportMappingForm
              key={job.version}
              job={job}
              onSaved={accept}
              onCancel={job.status === "READY" ? () => setEditing(false) : undefined}
            />
          )}
          {job.version > 0 && <CrmImportRows key={job.id + ":" + job.version} job={job} />}
        </>
      )}
    </div>
  );
}
function ImportActions({
  job,
  canExecute,
  onSaved,
}: {
  job: CrmImportJob;
  canExecute: boolean;
  onSaved: (job: CrmImportJob) => void;
}) {
  const { t } = useTranslation();
  const keys = useImportRequestKey();
  const [action, setAction] = useState<"confirm" | "resume" | "cancel" | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const mutation = useMutation({
    mutationFn: async (type: "confirm" | "resume" | "cancel") => {
      const idempotencyKey = keys.get(type + ":" + job.version + ":" + job.previewToken);
      if (type === "confirm") {
        if (!job.previewToken || !confirmed) {
          throw new Error(t("crm.imports.confirmRequired"));
        }
        return crmImportsApi.confirm(job.id, {
          previewToken: job.previewToken,
          confirmed: true,
          idempotencyKey,
        });
      }
      return type === "resume"
        ? crmImportsApi.resume(job.id, idempotencyKey)
        : crmImportsApi.cancel(job.id, idempotencyKey);
    },
    onSuccess: (next) => {
      keys.clear();
      setAction(null);
      setConfirmed(false);
      onSaved(next);
    },
  });
  const download = useMutation({
    mutationFn: async () => {
      const blob = await crmImportsApi.errors(job.id);
      const url = URL.createObjectURL(blob);
      try {
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = "crm-import-errors.csv";
        anchor.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    },
  });
  const mayCancel = !["COMPLETED", "PARTIAL", "CANCELED", "EXPIRED"].includes(job.status);
  const stalled =
    activeImportStatuses.has(job.status) && Date.now() - Date.parse(job.updatedAt) >= 30000;
  function open(next: typeof action) {
    mutation.reset();
    setConfirmed(false);
    setAction(next);
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {canExecute && job.status === "READY" && (
          <Button variant="accent" onClick={() => open("confirm")}>
            {t("crm.imports.confirm")}
          </Button>
        )}
        {canExecute && (job.status === "BLOCKED" || stalled) && (
          <Button variant="outline" onClick={() => open("resume")}>
            {t("crm.imports.resume")}
          </Button>
        )}
        {mayCancel && (
          <Button variant="outline" onClick={() => open("cancel")}>
            {t("crm.imports.cancel")}
          </Button>
        )}
        {job.hasErrorReport && (
          <Button variant="outline" disabled={download.isPending} onClick={() => download.mutate()}>
            {t("crm.imports.downloadErrors")}
          </Button>
        )}
      </div>
      {download.isError && <ImportError error={download.error} />}
      <Dialog
        open={action !== null}
        onOpenChange={(open) => {
          if (!mutation.isPending && !open) {
            setAction(null);
            setConfirmed(false);
          }
        }}
      >
        <DialogContent className="border-border">
          <DialogHeader>
            <DialogTitle>{t("crm.imports." + action)}</DialogTitle>
            <DialogDescription>{t("crm.imports." + action + "Help")}</DialogDescription>
          </DialogHeader>
          {action === "confirm" && (
            <div className="flex items-start gap-3 rounded-lg border border-border p-3">
              <Checkbox
                id="import-confirm"
                checked={confirmed}
                onCheckedChange={(value) => setConfirmed(value === true)}
                disabled={mutation.isPending}
              />
              <Label htmlFor="import-confirm" className="leading-relaxed">
                {t("crm.imports.confirmRequired")}
              </Label>
            </div>
          )}
          {mutation.isError && <ImportError error={mutation.error} />}
          <DialogFooter className="gap-2 sm:space-x-0">
            <Button variant="outline" disabled={mutation.isPending} onClick={() => setAction(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant={action === "cancel" ? "destructive" : "accent"}
              disabled={mutation.isPending || (action === "confirm" && !confirmed)}
              onClick={() => {
                if (action) {
                  mutation.mutate(action);
                }
              }}
            >
              {t(mutation.isPending ? "common.loading" : "crm.imports." + action)}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
