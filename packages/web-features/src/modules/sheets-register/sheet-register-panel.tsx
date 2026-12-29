import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  LoadingSkeleton,
} from "@corely/ui";
import type { SheetSource } from "@corely/contracts";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { sheetRegisterClient } from "./sheet-register-client";

const owner = {
  "vendor-bill": ["purchasing.read", "purchasing.write"],
  expense: ["expenses.read", "expenses.write"],
  "expense-claim": ["expenses.claims.bookkeeping"],
};

export function SheetRegisterPanel({
  source,
  approved,
}: {
  source: SheetSource;
  approved: boolean;
}) {
  const { activeWorkspaceId } = useWorkspace();
  const effective = useEffectivePermissions().data?.permissions;
  const can = (permission: string) => hasPermission(effective, permission);
  if (
    !activeWorkspaceId ||
    !owner[source.kind].every(can) ||
    (!can("settings.integrations.read") && !can("settings.integrations.manage"))
  )
    return null;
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
  source,
  workspaceId,
  approved,
}: {
  source: SheetSource;
  workspaceId: string;
  approved: boolean;
}) {
  const { t } = useTranslation();
  const client = useMemo(() => sheetRegisterClient(workspaceId), [workspaceId]);
  const cache = useQueryClient();
  const key = ["sheets-register-record", workspaceId, source.kind, source.id];
  const [picked, setPicked] = useState<number>();
  const settings = useQuery({
    queryKey: ["sheets-register-settings", workspaceId],
    queryFn: client.settings,
    retry: false,
  });
  const active = Boolean(settings.data?.available || settings.data?.mapping);
  const configured = settings.data?.connection === "connected" && settings.data.mapping;
  const history = useQuery({
    queryKey: key,
    queryFn: () => client.history(source),
    enabled: active,
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.some(({ outcome }) => outcome === "pending") ? 2000 : false,
    meta: { persist: false },
  });
  const preview = useMutation({
    mutationFn: () => client.preview(source),
    onSuccess: () => setPicked(undefined),
  });
  const publish = useMutation({
    mutationFn: () => {
      const current = preview.data;
      if (!current) throw new Error("Open a register preview first.");
      const option = current.candidates.find(({ row }) => row === picked);
      const action =
        current.state === "corrected"
          ? "correction"
          : current.state === "match"
            ? "match"
            : "append";
      return client.publish(source, {
        action,
        snapshot: current.snapshot,
        ...(option ? { candidate: { row: option.row, signature: option.signature } } : {}),
      });
    },
    onSuccess: () => {
      preview.reset();
      void cache.invalidateQueries({ queryKey: key });
    },
  });
  const data = preview.data;
  const publishing = history.data?.some(({ outcome }) => outcome === "pending");
  if (!active) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("sheetRegister.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {!configured && (
          <Button asChild variant="link" className="h-auto p-0">
            <Link to="/settings/workspace">{t("sheetRegister.openSettings")}</Link>
          </Button>
        )}
        {history.isPending && <LoadingSkeleton variant="list" label={t("common.loading")} />}
        {history.data?.slice(0, 5).map((item) => (
          <div
            className="flex flex-wrap items-center gap-2 rounded-md border p-3"
            key={`${item.revision}:${item.updatedAt}`}
          >
            <Badge variant="outline">{t(`sheetRegister.outcome.${item.outcome}`)}</Badge>
            {item.error && (
              <p className="text-sm text-muted-foreground">
                {t(`sheetRegister.errors.${item.error}`, {
                  defaultValue: t("sheetRegister.previewError"),
                })}
              </p>
            )}
            {item.url && (
              <a
                className="text-sm text-primary underline"
                href={item.url}
                target="_blank"
                rel="noreferrer"
              >
                {t("sheetRegister.openSheet")}
              </a>
            )}
          </div>
        ))}
        {(history.isError || preview.isError || publish.isError) && (
          <p role="alert" className="text-sm text-destructive">
            {t("sheetRegister.previewError")}
          </p>
        )}
        {configured && approved && !publishing && (
          <Button
            type="button"
            variant="outline"
            disabled={preview.isPending || publish.isPending}
            onClick={() => preview.mutate()}
          >
            {t(data ? "sheetRegister.refresh" : "sheetRegister.preview")}
          </Button>
        )}
        {data && (
          <div className="space-y-3 rounded-md border p-3 text-sm">
            <p className="font-medium break-words">
              {t("sheetRegister.destination", { workbook: data.register, tab: data.tab })}
            </p>
            <dl className="grid gap-1">
              {data.values.map(({ field, header, value }) => (
                <div key={field} className="grid grid-cols-2 gap-2">
                  <dt className="text-muted-foreground break-words">{header}</dt>
                  <dd className="break-all">
                    {field === "received" ? data.received : String(value ?? "—")}
                  </dd>
                </div>
              ))}
            </dl>
            <p role="status">{t(`sheetRegister.state.${data.state}`)}</p>
            {data.state === "match" && (
              <fieldset className="min-w-0 space-y-2">
                <legend className="font-medium">
                  {t("sheetRegister.matchCandidates", { count: data.candidates.length })}
                </legend>
                {data.candidates.map((candidate) => (
                  <label
                    key={candidate.row}
                    className="flex items-start gap-2 rounded-md border p-2"
                  >
                    <input
                      type="radio"
                      name={`register-match-${source.id}`}
                      checked={picked === candidate.row}
                      onChange={() => setPicked(candidate.row)}
                    />
                    <span className="min-w-0 break-words">
                      {t("sheetRegister.row", { row: candidate.row })} ·{" "}
                      {candidate.values
                        .slice(0, 7)
                        .map((value, i) => (data.values[i]?.field === "received" ? null : value))
                        .filter((value) => value !== null)
                        .join(" · ")}
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
            {["append", "match", "corrected"].includes(data.state) && (
              <Button
                type="button"
                disabled={publish.isPending || (data.state === "match" && picked === undefined)}
                onClick={() => publish.mutate()}
              >
                {t(
                  data.state === "match"
                    ? "sheetRegister.confirmMatch"
                    : data.state === "corrected"
                      ? "sheetRegister.confirmCorrection"
                      : "sheetRegister.confirmPublish"
                )}
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
