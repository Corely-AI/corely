import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { DEFAULT_DRIVE_FILING_TEMPLATE } from "@corely/contracts";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  LoadingSkeleton,
} from "@corely/ui";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { driveFilingClient } from "./drive-filing-client";
import { selectGoogleFolder } from "./google-folder-picker";

export function DriveFilingSettings({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const effective = useEffectivePermissions();
  const canManage = hasPermission(effective.data?.permissions, "settings.integrations.manage");
  const canRead =
    canManage || hasPermission(effective.data?.permissions, "settings.integrations.read");
  const client = useMemo(() => driveFilingClient(workspaceId), [workspaceId]);
  const queryClient = useQueryClient();
  const queryKey = ["drive-filing-settings", workspaceId];
  const proofKey = `corely-drive-consent:${workspaceId}`;
  const settings = useQuery({ queryKey, queryFn: client.settings, enabled: canRead, retry: false });
  const [folder, setFolder] = useState("");
  const [template, setTemplate] = useState(DEFAULT_DRIVE_FILING_TEMPLATE);
  const [automatic, setAutomatic] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const destination = settings.data?.destination;
    if (destination) {
      setFolder(destination.folder.id);
      setTemplate(destination.template);
      setAutomatic(destination.mode === "on-approval");
      setConfirmed(false);
    }
  }, [settings.data?.destination]);

  const complete = useMutation({
    mutationFn: ({ ticket, proof }: { ticket: string; proof: string }) =>
      client.complete(ticket, proof),
    onSuccess: (next) => {
      queryClient.setQueryData(queryKey, next);
      setNotice(t("driveFiling.connected"));
    },
  });
  const { mutate: completeConsent } = complete;
  useEffect(() => {
    if (!canManage) {
      return;
    }
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const ticket = hash.get("driveTicket");
    const result = hash.get("driveResult");
    if (!ticket && !result) {
      return;
    }
    const proof = sessionStorage.getItem(proofKey);
    sessionStorage.removeItem(proofKey);
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + window.location.search
    );
    if (ticket && proof) {
      completeConsent({ ticket, proof });
    } else {
      setNotice(t("driveFiling.consentIncomplete"));
    }
  }, [canManage, completeConsent, proofKey, t]);

  const connect = useMutation({
    mutationFn: client.start,
    onSuccess: ({ consentUrl, browserProof }) => {
      const url = new URL(consentUrl);
      if (url.origin !== "https://accounts.google.com") {
        setNotice(t("driveFiling.consentIncomplete"));
        return;
      }
      sessionStorage.setItem(proofKey, browserProof);
      window.location.assign(url.toString());
    },
  });
  const disconnect = useMutation({
    mutationFn: client.disconnect,
    onSuccess: (next) => {
      queryClient.setQueryData(queryKey, next);
      setNotice(t("driveFiling.disconnected"));
    },
  });
  const picker = useMutation({
    mutationFn: async () => selectGoogleFolder(await client.picker()),
    onSuccess: (id) => {
      if (id) {
        setFolder(id);
      }
    },
  });
  const preview = useMutation({ mutationFn: () => client.folderPreview(folder.trim(), template) });
  const save = useMutation({
    mutationFn: () =>
      client.save({
        folderId: folder.trim(),
        template,
        mode: automatic ? "on-approval" : "manual",
        expectedRevision: settings.data?.destination?.revision ?? null,
        confirmAutomatic: confirmed,
      }),
    onSuccess: (next) => {
      queryClient.setQueryData(queryKey, next);
      setNotice(t("driveFiling.saved"));
    },
  });
  const error =
    connect.isError ||
    complete.isError ||
    disconnect.isError ||
    picker.isError ||
    preview.isError ||
    save.isError;
  const pending =
    connect.isPending ||
    complete.isPending ||
    disconnect.isPending ||
    picker.isPending ||
    preview.isPending ||
    save.isPending;

  if (!canRead) {
    return null;
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("driveFiling.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {settings.isPending && <LoadingSkeleton variant="form" label={t("common.loading")} />}
        {settings.isError && <p role="alert">{t("driveFiling.settingsError")}</p>}
        {settings.data && (
          <>
            {!settings.data.available && <p>{t("driveFiling.unavailable")}</p>}
            {settings.data.connection === "connected" && settings.data.account && (
              <p>{t("driveFiling.account", { account: settings.data.account })}</p>
            )}
            {notice && <p role="status">{notice}</p>}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {t("driveFiling.settingsError")}
              </p>
            )}
            {canManage && settings.data.available && (
              <div className="flex flex-wrap gap-2">
                <Button type="button" disabled={pending} onClick={() => connect.mutate()}>
                  {t(
                    settings.data.connection === "disconnected"
                      ? "driveFiling.connect"
                      : "driveFiling.reconnect"
                  )}
                </Button>
                {settings.data.connection !== "disconnected" && (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending}
                    onClick={() => disconnect.mutate()}
                  >
                    {t("driveFiling.disconnect")}
                  </Button>
                )}
              </div>
            )}
            {canManage && settings.data.connection === "connected" ? (
              <fieldset disabled={pending} className="min-w-0 space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="drive-filing-folder">{t("driveFiling.folder")}</Label>
                  <Input
                    id="drive-filing-folder"
                    value={folder}
                    onChange={(event) => {
                      setFolder(event.target.value);
                      preview.reset();
                    }}
                  />
                  {settings.data.pickerAvailable && (
                    <Button type="button" variant="outline" onClick={() => picker.mutate()}>
                      {t("driveFiling.chooseFolder")}
                    </Button>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="drive-filing-template">{t("driveFiling.naming")}</Label>
                  <Input
                    id="drive-filing-template"
                    value={template}
                    maxLength={120}
                    onChange={(event) => {
                      setTemplate(event.target.value);
                      preview.reset();
                    }}
                  />
                  <p className="text-sm text-muted-foreground">{t("driveFiling.tokens")}</p>
                </div>
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={automatic}
                    onChange={(event) => {
                      setAutomatic(event.target.checked);
                      setConfirmed(false);
                    }}
                  />
                  {t("driveFiling.automatic")}
                </label>
                {automatic && (
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(event) => setConfirmed(event.target.checked)}
                    />
                    {t("driveFiling.confirmAutomatic")}
                  </label>
                )}
                {preview.data && (
                  <dl className="grid gap-2 rounded-md border p-3 text-sm">
                    <dt className="font-medium">{t("driveFiling.validatedFolder")}</dt>
                    <dd className="break-all">
                      {preview.data.folder.name}
                      {preview.data.folder.sharedDrive ? ` · ${t("driveFiling.sharedDrive")}` : ""}
                    </dd>
                    <dt className="font-medium">{t("driveFiling.filenamePreview")}</dt>
                    <dd className="break-all">{preview.data.filename}</dd>
                  </dl>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={!folder.trim() || !template.trim()}
                    onClick={() => preview.mutate()}
                  >
                    {t("driveFiling.validate")}
                  </Button>
                  <Button
                    type="button"
                    disabled={!folder.trim() || !template.trim() || (automatic && !confirmed)}
                    onClick={() => save.mutate()}
                  >
                    {t("common.save")}
                  </Button>
                </div>
              </fieldset>
            ) : (
              settings.data.destination && (
                <p>
                  {t("driveFiling.destination", { folder: settings.data.destination.folder.name })}
                </p>
              )
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
