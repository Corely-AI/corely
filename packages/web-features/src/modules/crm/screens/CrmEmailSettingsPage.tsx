import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";
import {
  Badge,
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
  RadioGroup,
  RadioGroupItem,
} from "@corely/ui";
import {
  MAIL_OAUTH_PROVIDER_PARAM,
  MAIL_OAUTH_RESULT_PARAM,
  MAIL_OAUTH_TICKET_PARAM,
  MailOAuthProviderSchema,
  MailOAuthResultSchema,
  PLATFORM_MAIL_CREDENTIALS,
  mailOAuthAccountAddress,
  usesPlatformMailCredentials,
  type IntegrationConnectionDto,
  type MailOAuthProvider,
  type MailOAuthResult,
} from "@corely/contracts";
import { CrudListPageLayout } from "@corely/web-shared/shared/crud";
import { integrationsApi } from "@corely/web-shared/lib/integrations-api";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useCrmSearchScope } from "../hooks/use-crm-favorites";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { CrmMailboxAccess } from "../components/crm-mailbox-access";
import { ImportError } from "../components/crm-import-ui";
import {
  createMailOAuthBrowserBinding,
  takeMailOAuthBrowserProof,
} from "../lib/mail-oauth-browser";

/** Tickets already handed to the complete route (guards against effects running twice). */
const completedTickets = new Set<string>();

type MailKind = "resend" | MailOAuthProvider;
const MAIL_KINDS: readonly MailKind[] = ["resend", "google_gmail", "microsoft_graph_mail"];
const isMailKind = (value: unknown): value is MailKind =>
  typeof value === "string" && (MAIL_KINDS as readonly string[]).includes(value);

/** The connection a kind's settings show: the active one, else the most recently changed. */
function pickConnection(rows: IntegrationConnectionDto[], kind: MailKind) {
  const ofKind = rows
    .filter((row) => row.kind === kind)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  return ofKind.find((row) => row.status === "active") || ofKind[0] || null;
}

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
  const [params, setParams] = useSearchParams();
  // The OAuth callback returns here with a result code, or with a sealed ticket that this tab
  // completes. Keep them, then clean the address bar.
  const [oauthReturn] = useState(() => {
    const result = MailOAuthResultSchema.safeParse(params.get(MAIL_OAUTH_RESULT_PARAM));
    const provider = MailOAuthProviderSchema.safeParse(params.get(MAIL_OAUTH_PROVIDER_PARAM));
    return {
      result: result.success ? result.data : null,
      provider: provider.success ? provider.data : null,
      ticket: params.get(MAIL_OAUTH_TICKET_PARAM),
    };
  });
  useEffect(() => {
    if (
      params.has(MAIL_OAUTH_RESULT_PARAM) ||
      params.has(MAIL_OAUTH_PROVIDER_PARAM) ||
      params.has(MAIL_OAUTH_TICKET_PARAM)
    ) {
      const next = new URLSearchParams(params);
      next.delete(MAIL_OAUTH_RESULT_PARAM);
      next.delete(MAIL_OAUTH_PROVIDER_PARAM);
      next.delete(MAIL_OAUTH_TICKET_PARAM);
      setParams(next, { replace: true });
    }
  }, [params, setParams]);
  const client = useQueryClient();
  const [completed, setCompleted] = useState<{
    result: MailOAuthResult;
    connectionId?: string;
  } | null>(null);
  const completing = useRef(false);
  useEffect(() => {
    const { ticket, provider } = oauthReturn;
    if (!ticket || !provider || !activeWorkspaceId || completing.current) {
      return;
    }
    completing.current = true;
    if (completedTickets.has(ticket)) {
      return;
    }
    completedTickets.add(ticket);
    const browserProof = takeMailOAuthBrowserProof(provider);
    if (!browserProof) {
      // Opened in another tab or browser than the one that started the sign-in.
      setCompleted({ result: "session_mismatch" });
      return;
    }
    integrationsApi
      .completeMailOAuth(provider, { workspaceId: activeWorkspaceId, ticket, browserProof })
      .then(async (outcome) => {
        setCompleted({ result: outcome.result, connectionId: outcome.connectionId });
        await client.invalidateQueries({ queryKey: key("mail-connections") });
      })
      .catch(() => setCompleted({ result: "failed" }));
  }, [oauthReturn, activeWorkspaceId, client, key]);
  const oauthResult: MailOAuthResult | null =
    oauthReturn.result ?? (oauthReturn.ticket ? (completed?.result ?? null) : null);

  const queryKey = key("mail-connections");
  const connections = useQuery({
    queryKey,
    queryFn: async () =>
      (await integrationsApi.listConnections({ workspaceId: activeWorkspaceId! })).filter((row) =>
        isMailKind(row.kind)
      ),
    enabled: !!activeWorkspaceId,
    meta: { persist: false },
  });
  const rows = useMemo(() => connections.data ?? [], [connections.data]);
  const [picked, setPicked] = useState<MailKind | null>(oauthReturn.provider);
  const defaultKind = useMemo<MailKind>(() => {
    const active = rows
      .filter((row) => row.status === "active")
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0];
    return active && isMailKind(active.kind) ? active.kind : "resend";
  }, [rows]);
  const kind = picked ?? defaultKind;
  // After a sign-in, show the connection that sign-in stored, not just the newest of its kind.
  const signedIn = rows.find((row) => row.id === completed?.connectionId && row.kind === kind);
  const connection = signedIn ?? pickConnection(rows, kind);
  const [resendAddress, setResendAddress] = useState("");
  const mailboxAddress =
    kind === "resend" ? resendAddress : (mailOAuthAccountAddress(connection?.config) ?? "");
  const labels: Record<MailKind, string> = {
    resend: t("crm.emailSettings.providers.resend"),
    google_gmail: t("crm.emailSettings.providers.google_gmail"),
    microsoft_graph_mail: t("crm.emailSettings.providers.microsoft_graph_mail"),
  };

  return (
    <CrudListPageLayout title={t("crm.emailSettings.title")} subtitle={t("crm.mail.settingsHelp")}>
      <div className="max-w-3xl space-y-6 p-4 sm:p-6">
        {oauthReturn.provider &&
          (oauthResult ? (
            <OAuthResultNotice
              result={oauthResult}
              kind={oauthReturn.provider}
              provider={labels[oauthReturn.provider]}
            />
          ) : oauthReturn.ticket ? (
            <p role="status" className="rounded-md border border-border p-3 text-sm">
              {t("crm.emailSettings.oauthCompleting", { provider: labels[oauthReturn.provider] })}
            </p>
          ) : null)}
        <Card>
          <CardHeader>
            <CardTitle>{t("crm.emailSettings.providerTitle")}</CardTitle>
            <CardDescription>{t("crm.emailSettings.providerHelp")}</CardDescription>
          </CardHeader>
          <CardContent>
            <RadioGroup
              value={kind}
              onValueChange={(value) => isMailKind(value) && setPicked(value)}
              className="grid gap-2 sm:grid-cols-3"
              aria-label={t("crm.emailSettings.providerTitle")}
            >
              {MAIL_KINDS.map((option) => {
                const current = pickConnection(rows, option);
                return (
                  <Label
                    key={option}
                    htmlFor={"mail-provider-" + option}
                    className="flex cursor-pointer items-start gap-3 rounded-md border border-border p-3 has-[[data-state=checked]]:border-primary"
                  >
                    <RadioGroupItem value={option} id={"mail-provider-" + option} />
                    <span className="space-y-1">
                      <span className="block font-medium">{labels[option]}</span>
                      <span className="block text-xs font-normal text-muted-foreground">
                        {current?.status === "active"
                          ? t("crm.emailSettings.providerConnected")
                          : current?.status === "invalid"
                            ? t("crm.emailSettings.providerNeedsReconnect")
                            : t("crm.emailSettings.providerNotSetUp")}
                      </span>
                    </span>
                  </Label>
                );
              })}
            </RadioGroup>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>
              {kind === "resend"
                ? t("crm.emailSettings.connectionTitle")
                : t("crm.emailSettings.accountTitle", { provider: labels[kind] })}
            </CardTitle>
            <CardDescription>
              {kind === "resend"
                ? t("crm.mail.connectionHelp")
                : t("crm.emailSettings.accountHelp", { provider: labels[kind] })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {connections.isPending ? (
              <LoadingSkeleton variant="detail" label={t("common.loading")} />
            ) : connections.isError ? (
              <ImportError error={connections.error} retry={() => void connections.refetch()} />
            ) : kind === "resend" ? (
              <ResendConnectionForm
                connection={connection}
                address={resendAddress}
                setAddress={setResendAddress}
                queryKey={queryKey}
              />
            ) : (
              <OAuthAccount
                kind={kind}
                label={labels[kind]}
                connection={connection}
                queryKey={queryKey}
              />
            )}
          </CardContent>
        </Card>
        {!connections.isPending && !connections.isError && (
          <CrmMailboxAccess
            key={kind}
            connection={kind === "resend" || connection?.status === "active" ? connection : null}
            address={mailboxAddress}
          />
        )}
      </div>
    </CrudListPageLayout>
  );
}

function OAuthResultNotice({
  result,
  kind,
  provider,
}: {
  result: MailOAuthResult;
  kind: MailOAuthProvider;
  provider: string;
}) {
  const { t } = useTranslation();
  const message =
    result === "missing_scope" && kind === "google_gmail" ? "missing_send_scope" : result;
  const ok = result === "connected";
  return (
    <p
      role={ok ? "status" : "alert"}
      className={
        "rounded-md border p-3 text-sm " +
        (ok ? "border-border" : "border-destructive/50 text-destructive")
      }
    >
      {t("crm.emailSettings.oauthResult." + message, { provider })}
    </p>
  );
}

function OAuthAccount({
  kind,
  label,
  connection,
  queryKey,
}: {
  kind: MailOAuthProvider;
  label: string;
  connection: IntegrationConnectionDto | null;
  queryKey: readonly unknown[];
}) {
  const { t } = useTranslation(),
    { activeWorkspaceId } = useWorkspace(),
    { key } = useCrmSearchScope();
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const providers = useQuery({
    queryKey: key("mail-oauth-providers"),
    queryFn: () => integrationsApi.mailOAuthProviders(),
    meta: { persist: false },
  });
  const configured = providers.data?.providers.find((row) => row.kind === kind)?.configured;
  // Gmail sign-in never reads the mailbox, so its messages must not mention syncing.
  const sendOnly = kind === "google_gmail";
  const address = mailOAuthAccountAddress(connection?.config);
  const connected = connection?.status === "active" && connection.hasSecret;
  const start = useMutation({
    mutationFn: async () =>
      integrationsApi.startMailOAuth(kind, {
        workspaceId: activeWorkspaceId!,
        // Reconnect binds to the same account. After a disconnect, any account may sign in; the
        // server still reuses the old connection when the same account comes back.
        ...(connection && address && connection.status !== "disabled"
          ? { connectionId: connection.id }
          : {}),
        browserBinding: await createMailOAuthBrowserBinding(kind),
      }),
    onSuccess: ({ authorizationUrl }) => {
      window.location.assign(authorizationUrl);
    },
  });
  const disconnect = useMutation({
    mutationFn: () => integrationsApi.disconnectMailOAuth(connection!.id),
    onSuccess: async () => {
      setConfirming(false);
      await client.invalidateQueries({ queryKey });
      // Mailboxes on this account stop sending: refresh their access status too.
      await client.invalidateQueries({ queryKey: key("mail-policy") });
    },
  });
  useEffect(() => setConfirming(false), [connection?.id]);

  if (providers.isPending) {
    return <LoadingSkeleton variant="detail" label={t("common.loading")} />;
  }
  if (providers.isError) {
    return <ImportError error={providers.error} retry={() => void providers.refetch()} />;
  }
  const busy = start.isPending || disconnect.isPending;
  return (
    <div className="space-y-4">
      {connection && address ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium break-all">{address}</span>
          <Badge
            variant={connected ? "success" : connection.status === "invalid" ? "warning" : "muted"}
          >
            {connected
              ? t("crm.emailSettings.statusConnected")
              : connection.status === "invalid"
                ? t("crm.emailSettings.statusReconnect")
                : t("crm.emailSettings.statusDisconnected")}
          </Badge>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t("crm.emailSettings.notConnected", { provider: label })}
        </p>
      )}
      {connection?.status === "invalid" && (
        <p role="alert" className="text-sm text-destructive">
          {t(
            sendOnly
              ? "crm.emailSettings.reconnectHelpSendOnly"
              : "crm.emailSettings.reconnectHelp",
            { provider: label }
          )}
        </p>
      )}
      {!configured && (
        <p role="note" className="text-sm text-muted-foreground">
          {t("crm.emailSettings.oauthNotConfigured", { provider: label })}
        </p>
      )}
      {start.isError && <ImportError error={start.error} />}
      {disconnect.isError && <ImportError error={disconnect.error} />}
      {confirming && connection ? (
        <div className="space-y-3 rounded-md border border-border p-3" role="group">
          <p className="text-sm">
            {t(
              sendOnly
                ? "crm.emailSettings.disconnectConfirmSendOnly"
                : "crm.emailSettings.disconnectConfirm",
              { provider: label }
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="destructive"
              type="button"
              disabled={busy}
              onClick={() => disconnect.mutate()}
            >
              {t("crm.emailSettings.disconnect")}
            </Button>
            <Button
              variant="outline"
              type="button"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            variant="accent"
            type="button"
            disabled={!activeWorkspaceId || !configured || busy}
            onClick={() => start.mutate()}
          >
            {connection && address
              ? t("crm.emailSettings.reconnect", { provider: label })
              : t("crm.emailSettings.connect", { provider: label })}
          </Button>
          {connection?.hasSecret && (
            <Button
              variant="outline"
              type="button"
              disabled={busy}
              onClick={() => setConfirming(true)}
            >
              {t("crm.emailSettings.disconnect")}
            </Button>
          )}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {t(sendOnly ? "crm.emailSettings.oauthPrivacySendOnly" : "crm.emailSettings.oauthPrivacy", {
          provider: label,
        })}
      </p>
    </div>
  );
}

function ResendConnectionForm({
  connection,
  address,
  setAddress,
  queryKey,
}: {
  connection: IntegrationConnectionDto | null;
  address: string;
  setAddress: (value: string) => void;
  queryKey: readonly unknown[];
}) {
  const { t } = useTranslation(),
    { activeWorkspaceId } = useWorkspace(),
    { key } = useCrmSearchScope();
  const client = useQueryClient();
  const [name, setName] = useState(""),
    [replyTo, setReplyTo] = useState(""),
    [secret, setSecret] = useState(""),
    [platform, setPlatform] = useState(false);
  const [saved, setSaved] = useState(false),
    [checked, setChecked] = useState(false);
  // Only the Corely tenant may send with Corely's own email configuration.
  const platformMail = useQuery({
    queryKey: key("mail-connections", "platform"),
    queryFn: () => integrationsApi.platformMail(),
    meta: { persist: false },
  });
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
  }, [connection, setAddress]);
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
          <p className="text-xs text-muted-foreground">{t("crm.emailSettings.apiKeyLeaveBlank")}</p>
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
  );
}
