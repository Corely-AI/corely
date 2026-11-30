import { HttpError } from "@corely/api-client";
import {
  RemoteMcpConnectionsSchema,
  RemoteMcpConsentResultSchema,
  RemoteMcpConsentViewSchema,
  remoteMcpSettingsPath,
  resolveCorelyLocale,
  type CorelyLocale,
} from "@corely/contracts";
import { Button, Card, CardContent, CardHeader, CardTitle, LoadingSkeleton } from "@corely/ui";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { ConfirmDeleteDialog } from "@corely/web-shared/shared/crud";
import { useSurfaceId } from "@corely/web-shared/shared/surface";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import localizedCopy from "./remote-mcp-copy.json";
import { remoteMcpScopeCopy } from "./remote-mcp-scope-copy";

const endpoint = "/identity/mcp-connections";
const messages: Partial<Record<CorelyLocale, typeof localizedCopy.en>> = localizedCopy;

function useCopy() {
  const { i18n, t } = useTranslation();
  const locale = resolveCorelyLocale(i18n.resolvedLanguage);
  return { copy: messages[locale] ?? localizedCopy.en, locale, loading: t("common.loading") };
}

function useScope() {
  const { user } = useAuth();
  const { activeWorkspaceId } = useWorkspace();
  const surfaceId = useSurfaceId();
  if (!user?.activeTenantId || !activeWorkspaceId || surfaceId !== "platform") {
    return null;
  }
  return { tenantId: user.activeTenantId, userId: user.userId, workspaceId: activeWorkspaceId };
}
type Scope = NonNullable<ReturnType<typeof useScope>>;

function connectionsKey(scope: Scope | null) {
  return ["remote-mcp-connections", scope?.tenantId, scope?.userId, scope?.workspaceId];
}

function request(
  workspaceId: string,
  subpath: string,
  method: "GET" | "POST" | "DELETE",
  signal?: AbortSignal,
  body?: object
) {
  return apiClient.request<unknown>(
    `${endpoint}${subpath}`,
    {
      method,
      headers: { "X-Workspace-Id": workspaceId },
      body: body && JSON.stringify(body),
    },
    { workspaceScope: "none", signal }
  );
}

function useConnections(scope: Scope | null) {
  return useQuery({
    queryKey: connectionsKey(scope),
    queryFn: scope
      ? async ({ signal }) =>
          RemoteMcpConnectionsSchema.parse(await request(scope.workspaceId, "", "GET", signal))
      : skipToken,
    retry: false,
  });
}

export function RemoteMcpSettingsLink() {
  const scope = useScope();
  const { copy } = useCopy();
  const { data } = useConnections(scope);
  if (!data?.enabled) {
    return null;
  }
  return (
    <Link
      to={remoteMcpSettingsPath}
      className="rounded-lg border border-border bg-card p-4 text-card-foreground hover:bg-accent hover:text-accent-foreground"
    >
      <span className="block font-medium">{copy.title}</span>
      <span className="mt-1 block text-sm text-muted-foreground">{copy.description}</span>
    </Link>
  );
}

export function RemoteMcpConnectionsPage() {
  const scope = useScope();
  const { copy } = useCopy();
  const location = useLocation();
  const challenge = new URLSearchParams(location.hash.slice(1)).get("request");
  return (
    <div className="max-w-3xl space-y-6 p-6 lg:p-8">
      <Link
        to="/settings"
        className="text-sm font-medium text-primary underline underline-offset-4"
      >
        {copy.back}
      </Link>
      <header className="space-y-2">
        <h1 className="text-h1">{challenge ? copy.requestTitle : copy.title}</h1>
        <p className="text-muted-foreground">
          {challenge ? copy.requestDescription : copy.description}
        </p>
      </header>
      {scope ? (
        <ConnectionContent
          key={JSON.stringify([...connectionsKey(scope), location.key])}
          scope={scope}
          challenge={challenge}
          locationKey={location.key}
        />
      ) : (
        <p>{copy.chooseWorkspace}</p>
      )}
    </div>
  );
}

function ConnectionContent({
  scope,
  challenge,
  locationKey,
}: {
  scope: Scope;
  challenge: string | null;
  locationKey: string;
}) {
  return challenge ? (
    <Consent scope={scope} challenge={challenge} locationKey={locationKey} />
  ) : (
    <Connections scope={scope} />
  );
}

function Consent({
  scope,
  challenge,
  locationKey,
}: {
  scope: Scope;
  challenge: string;
  locationKey: string;
}) {
  const { copy, locale, loading } = useCopy();
  const query = useQuery({
    queryKey: [...connectionsKey(scope), "consent", locationKey],
    queryFn: async ({ signal }) =>
      RemoteMcpConsentViewSchema.parse(
        await request(scope.workspaceId, "/preview", "POST", signal, { request: challenge })
      ),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"requestError" | "actionError">();
  const pendingAction = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => pendingAction.current?.abort(), []);
  const view = query.data;

  async function decide(decision: "allow" | "deny") {
    if (!view || pendingAction.current) {
      return;
    }
    const controller = new AbortController();
    pendingAction.current = controller;
    setBusy(true);
    setError(undefined);
    try {
      const result = RemoteMcpConsentResultSchema.parse(
        await request(scope.workspaceId, "/decide", "POST", controller.signal, {
          approval: view.approval,
          decision,
        })
      );
      if (!controller.signal.aborted) {
        window.location.replace(result.redirectTo);
        return;
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        setBusy(false);
        setError(
          cause instanceof HttpError && cause.status === 409 ? "requestError" : "actionError"
        );
        pendingAction.current = undefined;
      }
    }
  }

  if (query.isPending) {
    return <LoadingSkeleton label={loading} variant="form" />;
  }
  if (!view || query.isError || error === "requestError") {
    return (
      <p role="alert" className="text-destructive">
        {copy.requestError}
      </p>
    );
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{view.clientName}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <dl className="grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-sm text-muted-foreground">{copy.workspace}</dt>
            <dd>{view.workspaceName}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">{copy.access}</dt>
            <dd>
              {view.scopes?.length ? (
                <ul className="list-disc pl-4">
                  {view.scopes.map((scope) => (
                    <li key={scope}>{remoteMcpScopeCopy(locale, scope)}</li>
                  ))}
                </ul>
              ) : (
                copy.tasks
              )}
            </dd>
          </div>
        </dl>
        <p className="text-sm text-muted-foreground">
          {copy.duration.replace("{{minutes}}", String(view.expiresInMinutes))}
        </p>
        {!view.canApprove && (
          <p role="status" className="text-sm text-muted-foreground">
            {copy.denied}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {copy.actionError}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <Button variant="outline" disabled={busy} onClick={() => void decide("deny")}>
            {copy.deny}
          </Button>
          <Button disabled={busy || !view.canApprove} onClick={() => void decide("allow")}>
            {busy ? loading : copy.allow}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function Connections({ scope }: { scope: Scope }) {
  const { copy, locale, loading } = useCopy();
  const query = useConnections(scope);
  const queryClient = useQueryClient();
  const [working, setWorking] = useState<string>();
  const [status, setStatus] = useState<"success" | "error">();
  const formatter = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });

  async function revoke(id: string) {
    setStatus(undefined);
    setWorking(id);
    try {
      await request(scope.workspaceId, `/${id}`, "DELETE");
      await queryClient.invalidateQueries({ queryKey: connectionsKey(scope), exact: true });
      setStatus("success");
    } catch {
      setStatus("error");
    } finally {
      setWorking(undefined);
    }
  }

  if (query.isPending) {
    return <LoadingSkeleton label={loading} variant="list" />;
  }
  if (query.isError) {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-destructive">
          {copy.loadError}
        </p>
        <Button variant="outline" onClick={() => void query.refetch()}>
          {copy.retry}
        </Button>
      </div>
    );
  }
  if (!query.data.enabled) {
    return <p>{copy.disabled}</p>;
  }

  return (
    <div className="space-y-4">
      {status === "success" && <p role="status">{copy.revoked}</p>}
      {status === "error" && (
        <p role="alert" className="text-destructive">
          {copy.actionError}
        </p>
      )}
      {query.data.connections.length === 0 ? (
        <p className="text-muted-foreground">{copy.empty}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          {query.data.connections.map(({ id, clientName, expiresAt }) => (
            <li key={id} className="flex flex-wrap items-center justify-between gap-4 p-4">
              <div>
                <p className="font-medium">{clientName}</p>
                <p className="text-sm text-muted-foreground">
                  {copy.expires.replace("{{time}}", formatter.format(new Date(expiresAt)))}
                </p>
              </div>
              <ConfirmDeleteDialog
                title={copy.revoke}
                description={copy.revokeConfirm}
                confirmLabel={copy.revoke}
                cancelLabel={copy.cancel}
                trigger={
                  <Button variant="outline" disabled={Boolean(working)}>
                    {working === id ? loading : copy.revoke}
                  </Button>
                }
                onConfirm={() => revoke(id)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
