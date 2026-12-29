import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { DriveFilingSource } from "@corely/contracts";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  LoadingSkeleton,
} from "@corely/ui";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { driveFilingClient } from "./drive-filing-client";

export function DriveFilingPanel({
  source,
  approved,
}: {
  source: DriveFilingSource;
  approved: boolean;
}) {
  const { activeWorkspaceId } = useWorkspace();
  const effective = useEffectivePermissions();
  const can = (permission: string) => hasPermission(effective.data?.permissions, permission);
  const ownerPermissions = {
    "vendor-bill": ["purchasing.read", "purchasing.write"],
    expense: ["expenses.read", "expenses.write"],
    "expense-claim": ["expenses.claims.bookkeeping"],
  } as const;
  if (
    !activeWorkspaceId ||
    !ownerPermissions[source.kind].every(can) ||
    (!can("settings.integrations.read") && !can("settings.integrations.manage"))
  ) {
    return null;
  }
  return (
    <ScopedPanel
      key={`${activeWorkspaceId}:${source.kind}:${source.id}`}
      workspaceId={activeWorkspaceId}
      source={source}
      approved={approved}
    />
  );
}

function ScopedPanel({
  workspaceId,
  source,
  approved,
}: {
  workspaceId: string;
  source: DriveFilingSource;
  approved: boolean;
}) {
  const { t } = useTranslation();
  const client = useMemo(() => driveFilingClient(workspaceId), [workspaceId]);
  const cache = useQueryClient();
  const key = ["drive-filing", workspaceId, source.kind, source.id];
  const settings = useQuery({
    queryKey: ["drive-filing-settings", workspaceId],
    queryFn: client.settings,
    retry: false,
  });
  const history = useQuery({
    queryKey: key,
    queryFn: () => client.history(source),
    enabled: Boolean(settings.data?.available || settings.data?.destination),
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.some((job) => job.status === "pending") ? 2500 : false,
    meta: { persist: false },
  });
  const [selected, setSelected] = useState<string[]>([]);
  const preview = useMutation({
    mutationFn: () => client.preview(source),
    onSuccess: (data) =>
      setSelected(data.files.filter(({ kind }) => kind === "original").map(({ key }) => key)),
  });
  const request = useMutation({
    mutationFn: () => {
      if (!preview.data) {
        throw new Error("Open a Drive filing preview first.");
      }
      return client.file(source, {
        revision: preview.data.revision,
        destinationRevision: preview.data.destinationRevision,
        files: selected,
      });
    },
    onSuccess: () => {
      preview.reset();
      void cache.invalidateQueries({ queryKey: key });
    },
  });
  const action = useMutation({
    mutationFn: (command: { id: string; kind: "retry" | "verify" }) =>
      client.job(source, command.id, command.kind),
    onSuccess: () => void cache.invalidateQueries({ queryKey: key }),
  });
  const configured = settings.data?.connection === "connected" && settings.data.destination;
  if (!settings.data?.available && !settings.data?.destination && !history.data?.length) {
    return null;
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("driveFiling.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {!configured && (
          <Button variant="link" className="h-auto p-0" asChild>
            <Link to="/settings/workspace">{t("driveFiling.openSettings")}</Link>
          </Button>
        )}
        {history.isPending && <LoadingSkeleton variant="list" label={t("common.loading")} />}
        {history.isError && <p role="alert">{t("driveFiling.historyError")}</p>}
        {history.data?.length === 0 && (
          <p className="text-sm text-muted-foreground">{t("driveFiling.empty")}</p>
        )}
        {history.data?.map((job) => (
          <div
            className="grid gap-2 rounded-md border p-3 sm:flex sm:flex-wrap sm:items-center"
            key={job.id}
          >
            <span className="min-w-0 break-all text-sm font-medium">{job.name}</span>
            <Badge variant="outline">{t(`driveFiling.status.${job.status}`)}</Badge>
            {job.error && (
              <p className="text-sm text-muted-foreground">
                {t(`driveFiling.errors.${job.error}`)}
              </p>
            )}
            {job.fileUrl && job.error !== "file-moved" && job.error !== "file-unavailable" && (
              <a
                className="text-sm text-primary underline"
                href={job.fileUrl}
                target="_blank"
                rel="noreferrer"
              >
                {t("driveFiling.openFile")}
              </a>
            )}
            {configured && job.status === "failed" && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={action.isPending}
                onClick={() => action.mutate({ id: job.id, kind: "retry" })}
              >
                {t("driveFiling.retry")}
              </Button>
            )}
            {configured && job.fileUrl && job.status !== "superseded" && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={action.isPending}
                onClick={() => action.mutate({ id: job.id, kind: "verify" })}
              >
                {t("driveFiling.verify")}
              </Button>
            )}
          </div>
        ))}
        {(preview.isError || request.isError || action.isError) && (
          <p role="alert">{t("driveFiling.filingError")}</p>
        )}
        {configured && approved && !preview.data && (
          <Button
            type="button"
            variant="outline"
            disabled={preview.isPending}
            onClick={() => preview.mutate()}
          >
            {t("driveFiling.preview")}
          </Button>
        )}
        {preview.data && (
          <fieldset
            disabled={request.isPending}
            className="min-w-0 space-y-3 rounded-md border p-3"
          >
            <legend className="px-1 text-sm font-medium">
              {t("driveFiling.destination", { folder: preview.data.folder.name })}
            </legend>
            {preview.data.files.map((file) => (
              <label key={file.key} className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={selected.includes(file.key)}
                  onChange={(event) =>
                    setSelected((current) =>
                      event.target.checked
                        ? [...current, file.key]
                        : current.filter((key) => key !== file.key)
                    )
                  }
                />
                <span className="min-w-0 break-all">{file.name}</span>
              </label>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={!selected.length} onClick={() => request.mutate()}>
                {t("driveFiling.fileSelected")}
              </Button>
              <Button type="button" variant="outline" onClick={() => preview.reset()}>
                {t("common.cancel")}
              </Button>
            </div>
          </fieldset>
        )}
      </CardContent>
    </Card>
  );
}
