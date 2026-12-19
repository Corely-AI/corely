import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Checkbox,
  Input,
  Label,
  LoadingSkeleton,
} from "@corely/ui";
import { PLATFORM_MAIL_CREDENTIALS, usesPlatformMailCredentials } from "@corely/contracts";
import { CrudListPageLayout } from "@corely/web-shared/shared/crud";
import { integrationsApi } from "@corely/web-shared/lib/integrations-api";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useCrmSearchScope } from "../hooks/use-crm-favorites";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { CrmMailboxAccess } from "../components/crm-mailbox-access";
import { ImportError } from "../components/crm-import-ui";
export default function CrmEmailSettingsPage() {
  const { t } = useTranslation(),
    { key } = useCrmSearchScope(),
    grants = useEffectivePermissions();
  const scope = JSON.stringify(key());
  const manage =
    hasPermission(grants.data?.permissions, "settings.integrations.manage") &&
    hasPermission(grants.data?.permissions, "crm.mailboxes.manage");
  if (grants.isPending) {
    return <LoadingSkeleton variant="detail" className="p-6" label={t("common.loading")} />;
  }
  if (grants.isError) {
    return <ImportError error={grants.error} retry={() => void grants.refetch()} />;
  }
  if (!manage) {
    return (
      <p role="alert" className="p-6">
        {t("crm.mail.denied")}
      </p>
    );
  }
  return <SettingsContent key={scope} />;
}
function SettingsContent() {
  const { t } = useTranslation(),
    { activeWorkspaceId } = useWorkspace(),
    { key } = useCrmSearchScope();
  const client = useQueryClient();
  const [name, setName] = useState(""),
    [address, setAddress] = useState(""),
    [replyTo, setReplyTo] = useState(""),
    [secret, setSecret] = useState(""),
    [platform, setPlatform] = useState(false);
  const [saved, setSaved] = useState(false),
    [checked, setChecked] = useState(false);
  const queryKey = key("mail-connections", "resend");
  const connections = useQuery({
    queryKey,
    queryFn: () =>
      integrationsApi.listConnections({ workspaceId: activeWorkspaceId!, kind: "resend" }),
    enabled: !!activeWorkspaceId,
    meta: { persist: false },
  });
  // Only the Corely tenant may send with Corely's own email configuration.
  const platformMail = useQuery({
    queryKey: key("mail-connections", "platform"),
    queryFn: () => integrationsApi.platformMail(),
    meta: { persist: false },
  });
  const connection =
    connections.data?.find((row) => row.status === "active") || connections.data?.[0] || null;
  const platformAvailable = platformMail.data?.available === true;
  const usePlatform = platformAvailable && platform;
  useEffect(() => {
    const config = connection?.config || {};
    setName(connection?.displayName || "");
    setAddress(typeof config.fromAddress === "string" ? config.fromAddress : "");
    setReplyTo(typeof config.replyTo === "string" ? config.replyTo : "");
    setSecret("");
    setPlatform(usesPlatformMailCredentials(config));
    setSaved(false);
    setChecked(false);
  }, [connection]);
  const save = useMutation({
    mutationFn: async () => {
      const config = {
        fromAddress: address.trim(),
        ...(replyTo.trim() ? { replyTo: replyTo.trim() } : {}),
        ...(usePlatform ? { credentials: PLATFORM_MAIL_CREDENTIALS } : {}),
      };
      if (connection) {
        return integrationsApi.updateConnection(connection.id, {
          displayName: name.trim() || t("crm.emailSettings.defaultDisplayName"),
          status: "active",
          config,
          ...(!usePlatform && secret.trim() ? { secret: secret.trim() } : {}),
        });
      }
      return integrationsApi.createConnection({
        workspaceId: activeWorkspaceId!,
        kind: "resend",
        authMethod: "api_key",
        displayName: name.trim() || t("crm.emailSettings.defaultDisplayName"),
        config,
        ...(usePlatform ? {} : { secret: secret.trim() }),
      });
    },
    onSuccess: async () => {
      setSecret("");
      await client.invalidateQueries({ queryKey });
      setSaved(true);
    },
  });
  const test = useMutation({
    mutationFn: () => integrationsApi.testConnection(connection!.id),
    onSuccess: (result) => setChecked(result.ok),
  });
  return (
    <CrudListPageLayout title={t("crm.emailSettings.title")} subtitle={t("crm.mail.settingsHelp")}>
      <div className="max-w-3xl space-y-6 p-4 sm:p-6">
        <Card>
          <CardHeader>
            <CardTitle>{t("crm.emailSettings.connectionTitle")}</CardTitle>
            <CardDescription>{t("crm.mail.connectionHelp")}</CardDescription>
          </CardHeader>
          <CardContent>
            {connections.isPending ? (
              <LoadingSkeleton variant="detail" label={t("common.loading")} />
            ) : connections.isError ? (
              <ImportError error={connections.error} retry={() => void connections.refetch()} />
            ) : (
              <form
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  setSaved(false);
                  setChecked(false);
                  save.mutate();
                }}
              >
                <div className="space-y-2">
                  <Label htmlFor="mail-name">{t("crm.emailSettings.connectionName")}</Label>
                  <Input
                    id="mail-name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    maxLength={200}
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="mail-from">{t("crm.emailSettings.fromAddress")}</Label>
                    <Input
                      id="mail-from"
                      type="email"
                      required
                      value={address}
                      onChange={(event) => setAddress(event.target.value)}
                      placeholder="sales@example.com"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="mail-reply">{t("crm.emailSettings.replyToAddress")}</Label>
                    <Input
                      id="mail-reply"
                      type="email"
                      value={replyTo}
                      onChange={(event) => setReplyTo(event.target.value)}
                      placeholder="sales@example.com"
                    />
                  </div>
                </div>
                {platformAvailable && (
                  <div className="space-y-1">
                    <label className="flex items-center gap-2 text-sm" htmlFor="mail-platform">
                      <Checkbox
                        id="mail-platform"
                        checked={platform}
                        onCheckedChange={(value) => setPlatform(value === true)}
                        aria-describedby="mail-platform-help"
                      />
                      {t("crm.emailSettings.usePlatformMail")}
                    </label>
                    <p id="mail-platform-help" className="text-xs text-muted-foreground">
                      {t("crm.emailSettings.usePlatformMailHelp")}
                    </p>
                  </div>
                )}
                {!usePlatform && (
                  <div className="space-y-2">
                    <Label htmlFor="mail-secret">{t("crm.emailSettings.apiKeyLabel")}</Label>
                    <Input
                      id="mail-secret"
                      type="password"
                      autoComplete="new-password"
                      required={!connection?.hasSecret}
                      value={secret}
                      onChange={(event) => setSecret(event.target.value)}
                    />
                    <p className="text-xs text-muted-foreground">
                      {t("crm.emailSettings.apiKeyLeaveBlank")}
                    </p>
                  </div>
                )}
                {save.isError && <ImportError error={save.error} />}
                {test.isError && <ImportError error={test.error} />}
                {test.data && !test.data.ok && (
                  <p role="alert" className="text-sm">
                    {t("crm.mail.configInvalid")}
                  </p>
                )}
                {(saved || checked) && (
                  <p role="status" className="text-sm">
                    {t(checked ? "crm.mail.configChecked" : "crm.emailSettings.saved")}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="accent"
                    type="submit"
                    disabled={!activeWorkspaceId || save.isPending || test.isPending}
                  >
                    {t("common.save")}
                  </Button>
                  <Button
                    variant="outline"
                    type="button"
                    disabled={!connection || save.isPending || test.isPending}
                    onClick={() => test.mutate()}
                  >
                    {t("crm.mail.checkConfig")}
                  </Button>
                </div>
              </form>
            )}
          </CardContent>
        </Card>
        {!connections.isPending && !connections.isError && (
          <CrmMailboxAccess connection={connection} address={address} />
        )}
      </div>
    </CrudListPageLayout>
  );
}
