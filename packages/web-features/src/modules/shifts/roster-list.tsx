import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Badge,
  Button,
  Input,
  Label,
  LoadingSkeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@corely/ui";
import {
  CrudListPageLayout,
  CrudRowActions,
  PageHeader,
  PageLayout,
} from "@corely/web-shared/shared/crud";
import type { RosterPeriodList, RosterPeriodSummary } from "@corely/contracts";
import type { ShiftsClient } from "./shifts-client";
import {
  civilDates,
  commandErrorKind,
  formatCivilDate,
  shiftsCopy,
  statusOf,
  type ShiftsCopy,
  type ShiftsErrorKind,
} from "./shifts-copy";

const statusFilters = ["ACTIVE", "DRAFT", "PUBLISHED", "ARCHIVED", "ALL"] as const;
type StatusFilter = (typeof statusFilters)[number];

async function retryStorageKey(scope: string | undefined, signature: string) {
  if (!scope || !crypto.subtle) {
    return null;
  }
  const bytes = new TextEncoder().encode(JSON.stringify([scope, signature]));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hash = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `corely:shifts:pending-create:${hash}`;
}

function readRetryKey(storageKey: string | null) {
  try {
    return storageKey ? sessionStorage.getItem(storageKey) : null;
  } catch {
    return null;
  }
}

function writeRetryKey(storageKey: string | null, key: string | null) {
  if (!storageKey) {
    return;
  }
  try {
    if (key) {
      sessionStorage.setItem(storageKey, key);
    } else {
      sessionStorage.removeItem(storageKey);
    }
  } catch {
    // The local map still supports retries when browser storage is unavailable.
  }
}

function validTimezone(value: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return value.length > 0;
  } catch {
    return false;
  }
}

export function statusLabel(t: ShiftsCopy, status: RosterPeriodSummary["status"]) {
  return status === "DRAFT"
    ? t.statusDraft
    : status === "PUBLISHED"
      ? t.statusPublished
      : t.statusArchived;
}

export function RosterList({
  client,
  locale = "en",
  basePath = "/shifts/rosters",
  defaultTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone,
  retryScope,
}: {
  client: ShiftsClient;
  locale?: string;
  basePath?: string;
  defaultTimezone?: string;
  retryScope?: string;
}) {
  const t = shiftsCopy(locale);
  const navigate = useNavigate();
  const [status, setStatus] = useState<StatusFilter>("ACTIVE");
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<RosterPeriodList>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<"denied" | "error" | "">("");
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({
    name: "",
    timezone: defaultTimezone,
    startDate: "",
    endDate: "",
  });
  const [formError, setFormError] = useState<ShiftsErrorKind | "invalidForm" | "">("");
  const [busy, setBusy] = useState(false);
  const retryKeys = useRef(new Map<string, string>());
  const lifetime = useRef<AbortSignal>();

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller.signal;
    retryKeys.current.clear();
    return () => controller.abort();
  }, [client, retryScope]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    void client
      .listPeriods(status, page, controller.signal)
      .then((result) => !controller.signal.aborted && setData(result))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setData(undefined);
          setLoadError([401, 403].includes(statusOf(error)) ? "denied" : "error");
        }
      })
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [client, status, page, revision]);

  async function create(event: FormEvent) {
    event.preventDefault();
    const days = civilDates(form.startDate || "x", form.endDate || "x").length;
    if (
      !form.name.trim() ||
      !validTimezone(form.timezone) ||
      !form.startDate ||
      !form.endDate ||
      form.startDate > form.endDate ||
      days < 1 ||
      days > 31
    ) {
      setFormError("invalidForm");
      return;
    }
    const body = { ...form, name: form.name.trim() };
    const signature = JSON.stringify(body);
    const signal = lifetime.current;
    const pending = retryKeys.current;
    setBusy(true);
    setFormError("");
    try {
      const storageKey = await retryStorageKey(retryScope, signature);
      if (signal?.aborted) {
        return;
      }
      const key = pending.get(signature) ?? readRetryKey(storageKey) ?? crypto.randomUUID();
      pending.set(signature, key);
      writeRetryKey(storageKey, key);
      const created = await client.periodCommand("POST", "/periods", body, key);
      if (readRetryKey(storageKey) === key) {
        writeRetryKey(storageKey, null);
      }
      if (!signal?.aborted) {
        pending.delete(signature);
        navigate(`${basePath}/${created.id}`);
      }
    } catch (error: unknown) {
      if (signal?.aborted) {
        return;
      }
      const kind = commandErrorKind(error);
      if (kind === "denied") {
        setData(undefined);
        setCreating(false);
        setLoadError("denied");
      }
      setFormError(kind);
    } finally {
      if (!signal?.aborted) {
        setBusy(false);
      }
    }
  }

  if (loadError === "denied") {
    return (
      <PageLayout>
        <PageHeader title={t.title} />
        <p role="alert">{t.denied}</p>
      </PageLayout>
    );
  }
  return (
    <CrudListPageLayout
      title={t.title}
      subtitle={t.intro}
      primaryAction={
        data?.access.canManage && !creating ? (
          <Button onClick={() => setCreating(true)}>{t.newRoster}</Button>
        ) : null
      }
      afterHeading={<p className="text-sm text-muted-foreground">{t.plannedNote}</p>}
      toolbar={
        <div className="flex flex-col gap-1">
          <Label htmlFor="roster-status">{t.statusFilter}</Label>
          <select
            id="roster-status"
            className="h-10 rounded-md border bg-background px-3"
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as StatusFilter);
              setPage(1);
            }}
          >
            {statusFilters.map((value) => (
              <option key={value} value={value}>
                {value === "ACTIVE"
                  ? t.filterActive
                  : value === "ALL"
                    ? t.filterAll
                    : statusLabel(t, value)}
              </option>
            ))}
          </select>
        </div>
      }
    >
      {creating && (
        <form
          aria-label={t.newRoster}
          className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2"
          onSubmit={(event) => void create(event)}
          noValidate
        >
          <div className="grid gap-1 sm:col-span-2">
            <Label htmlFor="roster-name">{t.name}</Label>
            <Input
              id="roster-name"
              maxLength={120}
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
            />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="roster-start">{t.startDate}</Label>
            <Input
              id="roster-start"
              type="date"
              value={form.startDate}
              onChange={(event) => setForm({ ...form, startDate: event.target.value })}
            />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="roster-end">{t.endDate}</Label>
            <Input
              id="roster-end"
              type="date"
              value={form.endDate}
              onChange={(event) => setForm({ ...form, endDate: event.target.value })}
            />
          </div>
          <div className="grid gap-1 sm:col-span-2">
            <Label htmlFor="roster-timezone">{t.timezone}</Label>
            <Input
              id="roster-timezone"
              value={form.timezone}
              onChange={(event) => setForm({ ...form, timezone: event.target.value })}
            />
          </div>
          {formError && (
            <p role="alert" className="text-sm text-destructive sm:col-span-2">
              {t[formError === "error" ? "failed" : formError]}
            </p>
          )}
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Button type="submit" disabled={busy}>
              {t.create}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setCreating(false);
                setFormError("");
              }}
            >
              {t.cancel}
            </Button>
          </div>
        </form>
      )}
      {loading ? (
        <LoadingSkeleton variant="list" label={t.loading} />
      ) : loadError ? (
        <div className="space-y-3 p-6" role="alert">
          <p>{t.error}</p>
          <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      ) : data && data.items.length === 0 ? (
        <div className="p-8 text-center">
          <h2 className="font-semibold">{t.empty}</h2>
          <p className="text-muted-foreground">{t.emptyHint}</p>
          {page > 1 && (
            <Button className="mt-4" variant="outline" onClick={() => setPage(page - 1)}>
              {t.previous}
            </Button>
          )}
        </div>
      ) : (
        data && (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  {[t.name, t.period, t.statusFilter, t.shifts, t.publishedVersion, t.actions].map(
                    (label) => (
                      <TableHead key={label}>{label}</TableHead>
                    )
                  )}
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.items.map((period) => (
                  <TableRow key={period.id}>
                    <TableCell className="font-medium">
                      <Link
                        className="underline-offset-4 hover:underline"
                        to={`${basePath}/${period.id}`}
                      >
                        {period.name}
                      </Link>
                    </TableCell>
                    <TableCell>
                      {formatCivilDate(period.startDate, locale, false)} –{" "}
                      {formatCivilDate(period.endDate, locale, false)}
                      <span className="block text-xs text-muted-foreground">{period.timezone}</span>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Badge variant={period.status === "PUBLISHED" ? "default" : "secondary"}>
                          {statusLabel(t, period.status)}
                        </Badge>
                        {period.hasUnpublishedChanges && period.status !== "ARCHIVED" && (
                          <Badge variant="outline">{t.unpublished}</Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      {period.shiftCount} · {period.openShiftCount} {t.openShifts}
                    </TableCell>
                    <TableCell>
                      {period.publishedVersion
                        ? `${t.versionLabel} ${period.publishedVersion}`
                        : t.notPublished}
                    </TableCell>
                    <TableCell>
                      <CrudRowActions
                        primaryAction={{ label: t.open, href: `${basePath}/${period.id}` }}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4 text-sm">
              <span>
                {t.page} {data.page}
              </span>
              <div className="flex gap-2">
                <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  {t.previous}
                </Button>
                <Button
                  variant="outline"
                  disabled={data.page * data.pageSize >= data.total}
                  onClick={() => setPage(page + 1)}
                >
                  {t.next}
                </Button>
              </div>
            </div>
          </>
        )
      )}
    </CrudListPageLayout>
  );
}
