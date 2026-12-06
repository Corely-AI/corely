import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ClockifyRegionSchema,
  SaveClockifyConnectionSchema,
  type ClockifyRegion,
  type SaveClockifyConnection,
  type TimeSourceView,
  type TimeSyncResult,
} from "@corely/contracts";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  Input,
  Label,
  LoadingSkeleton,
} from "@corely/ui";
import { selectClass } from "./correction-dialog";
import { TimeSourceLinks } from "./time-source-links";
import { FreshnessNotice, LoadError } from "./time-shared";
import { useTimeCommand, useWorkingTimeScope } from "./use-working-time";
import { formatDateTime, statusOf, syncErrorKey } from "./working-time-format";

const connectionVariant = { active: "success", invalid: "danger", disabled: "muted" } as const;

function ConnectionForm({ view }: { view: TimeSourceView }) {
  const { t } = useTranslation();
  const scope = useWorkingTimeScope();
  const connection = view.connection;
  const [displayName, setDisplayName] = useState(connection?.displayName ?? "");
  const [workspaceId, setWorkspaceId] = useState(connection?.clockifyWorkspaceId ?? "");
  const [region, setRegion] = useState<ClockifyRegion>(connection?.region ?? "global");
  const [apiKey, setApiKey] = useState("");
  const [invalid, setInvalid] = useState(false);
  const save = useTimeCommand(
    (body: SaveClockifyConnection, key: string) => scope.requireClient().saveConnection(body, key),
    scope.queryKey
  );
  const test = useTimeCommand(
    (_: null, key: string) => scope.requireClient().test(key),
    scope.queryKey
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = SaveClockifyConnectionSchema.safeParse({
      displayName: displayName.trim() || null,
      clockifyWorkspaceId: workspaceId,
      region,
      ...(apiKey.trim() ? { apiKey } : {}),
    });
    setInvalid(!parsed.success || (!connection?.hasSecret && !apiKey.trim()));
    if (parsed.success && (connection?.hasSecret || apiKey.trim())) {
      test.reset();
      save.mutate(parsed.data, { onSuccess: () => setApiKey("") });
    }
  };

  return (
    <Card>
      <CardContent className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{t("workingTime.connectionTitle")}</h2>
          {connection && (
            <Badge variant={connectionVariant[connection.status]}>
              {t(`workingTime.connectionStatus.${connection.status}`)}
            </Badge>
          )}
        </div>
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2" noValidate>
          <div className="space-y-2">
            <Label htmlFor="clockify-name">{t("workingTime.connectionName")}</Label>
            <Input
              id="clockify-name"
              maxLength={120}
              value={displayName}
              disabled={save.isPending}
              onChange={(event) => setDisplayName(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="clockify-workspace">{t("workingTime.clockifyWorkspace")}</Label>
            <Input
              id="clockify-workspace"
              required
              autoComplete="off"
              value={workspaceId}
              disabled={save.isPending}
              onChange={(event) => setWorkspaceId(event.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="clockify-region">{t("workingTime.region")}</Label>
            <select
              id="clockify-region"
              className={selectClass}
              value={region}
              disabled={save.isPending}
              onChange={(event) => setRegion(event.target.value as ClockifyRegion)}
            >
              {ClockifyRegionSchema.options.map((value) => (
                <option key={value} value={value}>
                  {t(`workingTime.regions.${value}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="clockify-key">{t("workingTime.apiKey")}</Label>
            <Input
              id="clockify-key"
              type="password"
              autoComplete="new-password"
              placeholder={connection?.hasSecret ? t("workingTime.apiKeyStored") : undefined}
              value={apiKey}
              disabled={save.isPending}
              onChange={(event) => setApiKey(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">{t("workingTime.apiKeyHint")}</p>
          </div>
          {(invalid || save.error) && (
            <Alert variant="destructive" className="sm:col-span-2">
              <AlertDescription>
                {invalid ? t("workingTime.connectionInvalidInput") : t("workingTime.saveFailed")}
              </AlertDescription>
            </Alert>
          )}
          {save.isSuccess && !invalid && (
            <Alert className="sm:col-span-2">
              <AlertDescription>{t("workingTime.connectionSaved")}</AlertDescription>
            </Alert>
          )}
          {test.data && (
            <Alert variant={test.data.ok ? "default" : "destructive"} className="sm:col-span-2">
              <AlertDescription>
                {test.data.ok
                  ? t("workingTime.testOk", { total: test.data.userCount ?? 0 })
                  : t(syncErrorKey(test.data.error ?? "unavailable"))}
              </AlertDescription>
            </Alert>
          )}
          {test.error && (
            <Alert variant="destructive" className="sm:col-span-2">
              <AlertDescription>{t("workingTime.saveFailed")}</AlertDescription>
            </Alert>
          )}
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Button type="submit" disabled={save.isPending}>
              {t("workingTime.saveConnection")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={!connection?.hasSecret || test.isPending || save.isPending}
              onClick={() => test.mutate(null)}
            >
              {t("workingTime.testConnection")}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

function SyncResult({ result, locale }: { result: TimeSyncResult; locale: string }) {
  const { t } = useTranslation();
  const counts = ["created", "revised", "unchanged", "removed", "restored", "unsupported"] as const;
  return (
    <div className="space-y-2 text-sm">
      <p>
        <Badge variant={result.status === "completed" ? "success" : "warning"}>
          {t(`workingTime.syncStatus.${result.status}`)}
        </Badge>{" "}
        <span className="text-muted-foreground">
          {formatDateTime(result.finishedAt, locale)}
          {result.error ? ` · ${t(syncErrorKey(result.error))}` : ""}
        </span>
      </p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
        <dt className="text-muted-foreground">{t("workingTime.usersRead")}</dt>
        <dd className="tabular-nums">{result.usersRead}</dd>
        <dt className="text-muted-foreground">{t("workingTime.usersSkipped")}</dt>
        <dd className="tabular-nums">{result.usersSkipped}</dd>
        {counts.map((name) => (
          <div key={name} className="contents">
            <dt className="text-muted-foreground">{t(`workingTime.syncCount.${name}`)}</dt>
            <dd className="tabular-nums">{result[name]}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function SyncCard({ view, locale }: { view: TimeSourceView; locale: string }) {
  const { t } = useTranslation();
  const scope = useWorkingTimeScope();
  const sync = useTimeCommand(
    (_: null, key: string) => scope.requireClient().sync(undefined, key),
    scope.queryKey
  );
  const result = sync.data ?? view.lastSync;
  const syncError =
    sync.error && statusOf(sync.error) === 409
      ? t("workingTime.syncRunning")
      : sync.error
        ? t("workingTime.saveFailed")
        : null;
  return (
    <Card>
      <CardContent className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">{t("workingTime.syncTitle")}</h2>
            <p className="text-sm text-muted-foreground">{t("workingTime.syncHint")}</p>
          </div>
          <Button
            disabled={!view.connection?.hasSecret || sync.isPending}
            onClick={() => sync.mutate(null)}
          >
            {sync.isPending ? t("workingTime.syncing") : t("workingTime.syncNow")}
          </Button>
        </div>
        <FreshnessNotice freshness={view.freshness} locale={locale} />
        {syncError && (
          <Alert variant="destructive">
            <AlertDescription>{syncError}</AlertDescription>
          </Alert>
        )}
        {result && <SyncResult result={result} locale={locale} />}
      </CardContent>
    </Card>
  );
}

/** "Time sources": Clockify connection (write-only key), test, sync now and staff links. */
export function TimeSourcesPage() {
  const { t, i18n } = useTranslation();
  const scope = useWorkingTimeScope();
  const query = useQuery({
    queryKey: [...scope.queryKey, "sources"],
    queryFn: ({ signal }) => scope.requireClient().sources(signal),
    enabled: Boolean(scope.client),
    retry: (count, error) => statusOf(error) >= 500 && count < 1,
    meta: { persist: false },
  });
  const view = query.data;
  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 sm:p-6 lg:p-8">
      <div>
        <h1 className="text-h1 text-foreground">{t("workingTime.sourcesTitle")}</h1>
        <p className="text-sm text-muted-foreground">{t("workingTime.sourcesSubtitle")}</p>
      </div>
      {(query.isPending || (!scope.client && scope.loading)) && (
        <LoadingSkeleton label={t("workingTime.loading")} variant="form" />
      )}
      {query.isError && !view && (
        <LoadError error={query.error} onRetry={() => void query.refetch()} />
      )}
      {view && (
        <>
          <ConnectionForm view={view} />
          <SyncCard view={view} locale={i18n.language} />
          <TimeSourceLinks view={view} />
        </>
      )}
    </div>
  );
}
