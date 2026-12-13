import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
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
import { CrudListPageLayout, PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import {
  resolveCorelyLocale,
  type CustodyStaffOptions,
  type FollowUpItem,
  type FollowUpList,
} from "@corely/contracts";
import type { AssetsClient, FollowUpFilter } from "./assets-client";
import {
  assetsCopy,
  commandErrorKind,
  formatCivilDate,
  formatInstant,
  statusOf,
  type AssetsErrorKind,
} from "./assets-copy";

const selectClass = "h-10 w-full rounded-md border bg-background px-3";
const windows = [0, 7, 30, 90] as const;
const itemKey = (item: FollowUpItem) => [item.kind, item.source.recordId, item.dueDate].join(":");
const taskLanguage = (locale: string) => {
  const resolved = resolveCorelyLocale(locale);
  return resolved === "de" || resolved === "vi" ? resolved : "en";
};

/** Saves a private export without keeping its object URL. */
function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** Due returns and ending warranties with the origin of each date. Works without the assistant. */
export function FollowUps({
  client,
  locale = "en",
  basePath = "/equipment",
}: {
  client: AssetsClient;
  locale?: string;
  basePath?: string;
}) {
  const t = assetsCopy(locale);
  const [filter, setFilter] = useState<FollowUpFilter>({ kind: "", withinDays: 30, page: 1 });
  const [revision, setRevision] = useState(0);
  const [data, setData] = useState<FollowUpList>();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<"denied" | "error" | "">("");
  const [staff, setStaff] = useState<CustodyStaffOptions["items"]>();
  const [open, setOpen] = useState("");
  const [owner, setOwner] = useState("");
  const [remindOn, setRemindOn] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AssetsErrorKind | "">("");
  const [exportError, setExportError] = useState(false);
  const keys = useRef(new Map<string, string>());

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    void client
      .followUps(filter, controller.signal)
      .then((result) => !controller.signal.aborted && setData(result))
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) {
          setData(undefined);
          setLoadError([401, 403].includes(statusOf(failure)) ? "denied" : "error");
        }
      })
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [client, filter, revision]);

  function change(next: Partial<FollowUpFilter>) {
    setOpen("");
    setFilter({ ...filter, page: 1, ...next });
  }

  function openReminder(item: FollowUpItem) {
    setOpen(itemKey(item));
    setOwner("");
    setError("");
    setRemindOn(data && item.dueDate < data.asOf ? item.dueDate : (data?.asOf ?? item.dueDate));
    if (!staff) {
      void client
        .staffOptions()
        .then((result) => setStaff(result.items))
        .catch(() => setStaff([]));
    }
  }

  async function run(item: FollowUpItem, path: "" | "/cancel", body: unknown) {
    // A retry of the same action reuses its key; the API also keeps one reminder per date.
    const signature = JSON.stringify([item.equipment.id, path, body]);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    setBusy(true);
    setError("");
    try {
      await client.reminderCommand(item.equipment.id, path, body, key);
      keys.current.delete(signature);
      setOpen("");
      setRevision((value) => value + 1);
    } catch (failure: unknown) {
      const kind = commandErrorKind(failure);
      setError(kind);
      if (kind === "denied") {
        setData(undefined);
        setLoadError("denied");
      }
    } finally {
      setBusy(false);
    }
  }

  const identity = (item: FollowUpItem) => ({
    kind: item.kind,
    sourceId: item.source.recordId,
    dueDate: item.dueDate,
  });
  const submit = (item: FollowUpItem) => (event: FormEvent) => {
    event.preventDefault();
    if (owner && remindOn) {
      void run(item, "", {
        ...identity(item),
        remindOn,
        ownerStaffId: owner,
        language: taskLanguage(locale),
      });
    }
  };

  async function exportCsv() {
    setExportError(false);
    try {
      saveFile(await client.followUpsCsv(filter), `equipment-follow-ups-${data?.asOf}.csv`);
    } catch {
      setExportError(true);
    }
  }

  if (loadError === "denied") {
    return (
      <PageLayout>
        <PageHeader title={t.followTitle} back={{ to: basePath, label: t.back }} />
        <p role="alert">{t.followDenied}</p>
      </PageLayout>
    );
  }
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <CrudListPageLayout
      title={t.followTitle}
      subtitle={t.followIntro}
      primaryAction={
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={!data || data.total === 0}
            onClick={() => void exportCsv()}
          >
            {t.followExport}
          </Button>
          <Button asChild variant="outline">
            <Link to={basePath}>{t.back}</Link>
          </Button>
        </div>
      }
      afterHeading={
        exportError ? (
          <p role="alert" className="text-sm text-destructive">
            {t.followExportError}
          </p>
        ) : data && (!data.access.canReadCustody || !data.access.canUseTasks) ? (
          <div role="note" className="space-y-1 text-sm text-muted-foreground">
            {!data.access.canReadCustody && <p>{t.followWarrantiesOnly}</p>}
            {!data.access.canUseTasks && <p>{t.followNoTasks}</p>}
          </div>
        ) : null
      }
      toolbar={
        <div className="flex flex-wrap items-end gap-3">
          <div className="grid gap-1">
            <Label htmlFor="follow-kind">{t.followKind}</Label>
            <select
              id="follow-kind"
              className={selectClass}
              value={filter.kind}
              onChange={(event) => change({ kind: event.target.value as FollowUpFilter["kind"] })}
            >
              <option value="">{t.filterAll}</option>
              {data?.access.canReadCustody !== false && (
                <option value="RETURN">{t.followKindRETURN}</option>
              )}
              <option value="WARRANTY">{t.followKindWARRANTY}</option>
            </select>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="follow-window">{t.followWindow}</Label>
            <select
              id="follow-window"
              className={selectClass}
              value={filter.withinDays}
              onChange={(event) => change({ withinDays: Number(event.target.value) })}
            >
              {windows.map((days) => (
                <option key={days} value={days}>
                  {days === 0
                    ? t.followWindowToday
                    : t.followWindowDays.replace("{days}", `${days}`)}
                </option>
              ))}
            </select>
          </div>
        </div>
      }
    >
      {loading && !data ? (
        <LoadingSkeleton variant="list" label={t.loading} />
      ) : loadError || !data ? (
        <div className="space-y-3 p-6" role="alert">
          <p>{t.followLoadError}</p>
          <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      ) : data.items.length === 0 ? (
        <div className="p-8 text-center">
          <h2 className="font-semibold">{t.followEmpty}</h2>
        </div>
      ) : (
        <div aria-busy={loading || busy}>
          <Table>
            <TableHeader>
              <TableRow>
                {[t.title, t.followDue, t.custodyHolder, t.followSource, t.followReminder].map(
                  (label) => (
                    <TableHead key={label}>{label}</TableHead>
                  )
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.items.map((item) => (
                <TableRow key={itemKey(item)}>
                  <TableCell className="font-medium">
                    <Link
                      className="underline-offset-4 hover:underline"
                      to={`${basePath}/${item.equipment.id}`}
                    >
                      {item.equipment.assetTag}
                    </Link>
                    <span className="block text-xs font-normal text-muted-foreground">
                      {item.equipment.name}
                    </span>
                  </TableCell>
                  <TableCell>
                    <span className="block">{t[`followKind${item.kind}`]}</span>
                    <span className="mr-2">{formatCivilDate(item.dueDate, locale)}</span>
                    {item.overdue && (
                      <Badge variant={item.kind === "RETURN" ? "destructive" : "secondary"}>
                        {item.kind === "RETURN" ? t.followOverdue : t.followEnded}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    {item.custodian ? (
                      <>
                        {item.custodian.displayName ?? t.custodyUnknownStaff}
                        {item.custodian.departed && (
                          <Badge variant="destructive" className="ml-2">
                            {t.custodyDeparted}
                          </Badge>
                        )}
                      </>
                    ) : (
                      "–"
                    )}
                  </TableCell>
                  <TableCell className="text-sm">
                    {t[`followSource_${item.source.field}`]}
                    <span className="block text-xs text-muted-foreground">
                      {formatInstant(item.source.recordedAt, locale)}
                    </span>
                  </TableCell>
                  <TableCell className="min-w-56 space-y-2">
                    {item.reminder && (
                      <p className="text-sm">
                        {t[`followStatus_${item.reminder.status}`]}
                        {item.reminder.status === "SCHEDULED" &&
                          ` ${formatCivilDate(item.reminder.remindOn, locale)}`}{" "}
                        {item.reminder.taskId && (
                          <Link
                            className="underline underline-offset-4"
                            to={`/tasks?task=${encodeURIComponent(item.reminder.taskId)}`}
                          >
                            {t.followOpenTask}
                          </Link>
                        )}
                      </p>
                    )}
                    {item.canCancel && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          void run(item, "/cancel", {
                            ...identity(item),
                            version: item.reminder?.version,
                          })
                        }
                      >
                        {t.followCancelReminder}
                      </Button>
                    )}
                    {item.canRemind && open !== itemKey(item) && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => openReminder(item)}
                      >
                        {t.followRemind}
                      </Button>
                    )}
                    {open === itemKey(item) && (
                      <form
                        aria-label={t.followRemind}
                        className="grid gap-2 rounded-lg border p-3"
                        onSubmit={submit(item)}
                      >
                        <Label htmlFor="follow-owner">{t.followOwner}</Label>
                        <select
                          id="follow-owner"
                          className={selectClass}
                          value={owner}
                          onChange={(event) => setOwner(event.target.value)}
                          required
                        >
                          <option value="">{staff ? t.custodyChooseStaff : t.loading}</option>
                          {staff?.map((option) => (
                            <option key={option.staffId} value={option.staffId}>
                              {option.displayName}
                            </option>
                          ))}
                        </select>
                        <Label htmlFor="follow-on">{t.followRemindOn}</Label>
                        <Input
                          id="follow-on"
                          type="date"
                          value={remindOn}
                          max={item.kind === "WARRANTY" ? item.dueDate : undefined}
                          onChange={(event) => setRemindOn(event.target.value)}
                          required
                        />
                        <p className="text-xs text-muted-foreground">{t.followRemindHint}</p>
                        <div className="flex flex-wrap gap-2">
                          <Button type="submit" size="sm" disabled={busy}>
                            {t.followCreate}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => setOpen("")}
                          >
                            {t.cancel}
                          </Button>
                        </div>
                      </form>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {error && (
            <div role="alert" className="space-y-2 p-4 text-sm text-destructive">
              <p>{t[error]}</p>
              {(error === "conflict" || error === "dateChanged") && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setError("");
                    setOpen("");
                    setRevision((value) => value + 1);
                  }}
                >
                  {t.reload}
                </Button>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4 text-sm">
            <span>
              {t.page} {data.page} {t.of} {pages} · {data.total}
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                disabled={data.page <= 1}
                onClick={() => change({ page: filter.page - 1 })}
              >
                {t.previous}
              </Button>
              <Button
                variant="outline"
                disabled={data.page >= pages}
                onClick={() => change({ page: filter.page + 1 })}
              >
                {t.next}
              </Button>
            </div>
          </div>
        </div>
      )}
    </CrudListPageLayout>
  );
}
