import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Button, Label, LoadingSkeleton } from "@corely/ui";
import type {
  PlannedShift,
  PlannedShiftInput,
  RosterPeriodView,
  RosterPublicationList,
  ShiftTemplate,
  ShiftsStaffOption,
} from "@corely/contracts";
import type { ShiftsClient } from "./shifts-client";
import {
  civilDates,
  commandErrorKind,
  formatCivilDate,
  formatInstant,
  shiftsCopy,
  statusOf,
  type ShiftsErrorKind,
} from "./shifts-copy";
import { ShiftDialog } from "./shift-dialog";
import { AssignmentIssueNotice } from "./assignment-issue-notice";
import type { ShiftsCoverageClient } from "./coverage-client";
import { assignmentRejection, type AssignmentRejection } from "./coverage-copy";
import { CoveragePanel } from "./coverage-panel";
import { statusLabel } from "./roster-list";

type Loaded = {
  period: RosterPeriodView;
  publications: RosterPublicationList;
  staff: ShiftsStaffOption[];
  templates: ShiftTemplate[];
};
type Editing = { shift: PlannedShift | null } | null;

export function RosterDetail({
  client,
  periodId,
  locale = "en",
  backHref = "/shifts/rosters",
  coverageClient,
}: {
  client: ShiftsClient;
  /** SHIFT-02 coverage panel; omitted ⇒ no coverage section. */
  coverageClient?: ShiftsCoverageClient;
  periodId: string;
  locale?: string;
  backHref?: string;
}) {
  const t = shiftsCopy(locale);
  const [data, setData] = useState<Loaded>();
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<ShiftsErrorKind | "">("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(false);
  const [editing, setEditing] = useState<Editing>(null);
  const [confirm, setConfirm] = useState<{ kind: "archive" } | { kind: "remove"; id: string }>();
  const [templateId, setTemplateId] = useState("");
  const keys = useRef(new Map<string, string>());
  const lastShift = useRef<PlannedShiftInput | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [issue, setIssue] = useState<AssignmentRejection | null>(null);
  const denyAccess = useCallback(() => {
    setData(undefined);
    setEditing(null);
    setError("denied");
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError("");
    void Promise.all([
      client.period(periodId, signal),
      client.publications(periodId, signal),
      client.staff(signal),
      client.templates(signal),
    ])
      .then(([period, publications, staff, templates]) => {
        if (!signal.aborted) {
          setData({ period, publications, staff: staff.items, templates: templates.items });
          setTemplateId((current) => current || templates.items[0]?.id || "");
        }
      })
      .catch((failure: unknown) => {
        if (!signal.aborted) {
          setData(undefined);
          const status = statusOf(failure);
          setError(status === 404 ? "notFound" : [401, 403].includes(status) ? "denied" : "error");
        }
      })
      .finally(() => !signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [client, periodId, revision]);

  const staffNames = useMemo(
    () => new Map((data?.staff ?? []).map((option) => [option.id, option])),
    [data?.staff]
  );

  async function command(path: string, body: unknown, method: "POST" | "PATCH" = "POST") {
    // The same intent keeps its Idempotency-Key across retries until it succeeds.
    const signature = JSON.stringify([method, path, body]);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    setBusy(true);
    setError("");
    setNotice(false);
    setIssue(null);
    try {
      const period = await client.periodCommand(method, `/periods/${periodId}${path}`, body, key);
      keys.current.delete(signature);
      const publications =
        path === "/publish"
          ? await client.publications(periodId, new AbortController().signal)
          : undefined;
      setData((current) =>
        current
          ? { ...current, period, publications: publications ?? current.publications }
          : current
      );
      setEditing(null);
      setConfirm(undefined);
      setNotice(true);
      heading.current?.focus();
    } catch (failure: unknown) {
      const rejected = assignmentRejection(failure);
      if (rejected) {
        setIssue(rejected);
        return;
      }
      const kind = commandErrorKind(failure);
      if (kind === "denied" || kind === "notFound") {
        setData(undefined);
        setEditing(null);
        setConfirm(undefined);
        keys.current.clear();
      }
      setError(kind);
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) {
    return (
      <LoadingSkeleton variant="detail" label={t.loading} className="p-6 lg:p-8" withHeading />
    );
  }
  if (!data) {
    return (
      <div className="space-y-3 p-6 lg:p-8" role="alert">
        <Link className="underline" to={backHref}>
          ← {t.back}
        </Link>
        <p>{error === "denied" ? t.denied : error === "notFound" ? t.notFound : t.error}</p>
        {error !== "denied" && error !== "notFound" && (
          <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        )}
      </div>
    );
  }

  const { period, publications } = data;
  const archived = period.status === "ARCHIVED";
  const canManage = period.access.canManage && !archived;
  const canPublish =
    period.access.canPublish &&
    !archived &&
    (period.publishedVersion === null || period.hasUnpublishedChanges);
  const byDay = new Map<string, PlannedShift[]>();
  for (const shift of period.shifts) {
    byDay.set(shift.date, [...(byDay.get(shift.date) ?? []), shift]);
  }
  // SHIFT-02: a staffed shift may need `acknowledgeWarnings` after the server lists warnings.
  const saveShift = (shift: PlannedShiftInput, acknowledgeWarnings = false) =>
    void command(
      editing?.shift ? `/shifts/${editing.shift.id}` : "/shifts",
      { version: period.version, shift, ...(acknowledgeWarnings ? { acknowledgeWarnings } : {}) },
      editing?.shift ? "PATCH" : "POST"
    );

  return (
    <section className="min-w-0 space-y-6 px-4 py-5 sm:px-5 sm:py-6 lg:p-8" aria-busy={busy}>
      <Link className="text-sm underline" to={backHref}>
        ← {t.back}
      </Link>
      <header className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-2">
          <h1 ref={heading} tabIndex={-1} className="text-h1 text-foreground">
            {period.name}
          </h1>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
            <Badge variant={period.status === "PUBLISHED" ? "default" : "secondary"}>
              {statusLabel(t, period.status)}
            </Badge>
            {period.hasUnpublishedChanges && !archived && (
              <Badge variant="outline">{t.unpublished}</Badge>
            )}
            <span>
              {formatCivilDate(period.startDate, locale)} –{" "}
              {formatCivilDate(period.endDate, locale)}
            </span>
            <span>{period.timezone}</span>
            <span>
              {t.version} {period.version}
            </span>
            <span>
              {period.publishedVersion
                ? `${t.publishedVersion} ${period.publishedVersion}`
                : t.notPublished}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">{t.plannedNote}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canManage && (
            <Button disabled={busy} onClick={() => setEditing({ shift: null })}>
              {t.addShift}
            </Button>
          )}
          {period.access.canPublish && !archived && (
            <Button
              variant={canManage ? "outline" : "default"}
              disabled={busy || !canPublish}
              onClick={() => void command("/publish", { version: period.version })}
            >
              {canPublish ? t.publish : t.nothingToPublish}
            </Button>
          )}
          {canManage && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setConfirm({ kind: "archive" })}
            >
              {t.archive}
            </Button>
          )}
        </div>
      </header>

      {archived ? (
        <p className="rounded-md border p-3 text-sm">{t.archivedNotice}</p>
      ) : (
        !period.access.canManage && <p className="rounded-md border p-3 text-sm">{t.readOnly}</p>
      )}
      {period.access.canPublish && canPublish && (
        <p className="text-sm text-muted-foreground">{t.publishHint}</p>
      )}
      {notice && (
        <p role="status" className="text-sm">
          {t.saved}
        </p>
      )}
      {error && !editing && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-md border p-3 text-sm"
        >
          <span>{t[error === "error" ? "failed" : error]}</span>
          {error === "conflict" && (
            <Button size="sm" variant="outline" onClick={() => setRevision((value) => value + 1)}>
              {t.reload}
            </Button>
          )}
        </div>
      )}
      {confirm && (
        <div
          role="group"
          aria-label={confirm.kind === "archive" ? t.archive : t.removeShift}
          className="space-y-3 rounded-md border p-3"
        >
          <p>{confirm.kind === "archive" ? t.confirmArchive : t.confirmRemove}</p>
          <div className="flex gap-2">
            <Button
              disabled={busy}
              onClick={() =>
                void command(
                  confirm.kind === "archive" ? "/archive" : `/shifts/${confirm.id}/remove`,
                  { version: period.version }
                )
              }
            >
              {t.confirm}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setConfirm(undefined)}>
              {t.cancel}
            </Button>
          </div>
        </div>
      )}

      {canManage && (
        <section aria-labelledby="apply-template" className="space-y-2 rounded-md border p-3">
          <h2 id="apply-template" className="font-semibold">
            {t.applyTemplate}
          </h2>
          {data.templates.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.noTemplates}</p>
          ) : (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="grid gap-1">
                <Label htmlFor="template-select">{t.template}</Label>
                <select
                  id="template-select"
                  className="h-10 rounded-md border bg-background px-3"
                  value={templateId}
                  onChange={(event) => setTemplateId(event.target.value)}
                >
                  {data.templates.map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.name}
                    </option>
                  ))}
                </select>
              </div>
              <Button
                variant="outline"
                disabled={busy || !templateId}
                onClick={() => {
                  const template = data.templates.find((candidate) => candidate.id === templateId);
                  if (template) {
                    void command("/apply-template", {
                      version: period.version,
                      templateId: template.id,
                      templateVersion: template.version,
                    });
                  }
                }}
              >
                {t.applyTemplate}
              </Button>
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t.applyHint}</p>
        </section>
      )}

      {coverageClient && (
        <CoveragePanel
          client={client}
          coverageClient={coverageClient}
          period={period}
          staff={data.staff}
          locale={locale}
          onPeriodChange={(updated) =>
            setData((current) => (current ? { ...current, period: updated } : current))
          }
          onReload={() => setRevision((value) => value + 1)}
          onDenied={denyAccess}
        />
      )}

      <section aria-label={t.shifts} className="space-y-3">
        <h2 className="text-lg font-semibold">{t.shifts}</h2>
        <ol className="space-y-3">
          {civilDates(period.startDate, period.endDate).map((day) => (
            <li key={day} className="rounded-md border p-3">
              <h3 className="font-medium">{formatCivilDate(day, locale)}</h3>
              {(byDay.get(day) ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">{t.noShiftsDay}</p>
              ) : (
                <ul className="mt-2 divide-y">
                  {(byDay.get(day) ?? []).map((shift) => {
                    const staff = shift.staffId ? staffNames.get(shift.staffId) : undefined;
                    return (
                      <li
                        key={shift.id}
                        aria-label={`${shift.label} ${shift.startTime}`}
                        className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="font-medium">
                            {shift.startTime}–{shift.endTime}
                            {shift.endTime <= shift.startTime && (
                              <span className="ml-1 text-xs text-muted-foreground">
                                ({t.endsNextDay})
                              </span>
                            )}{" "}
                            · {shift.label}
                          </p>
                          <div className="text-sm">
                            {shift.staffId ? (
                              <>
                                {staff?.displayName ?? shift.staffId}
                                {staff?.archived && (
                                  <Badge variant="outline" className="ml-2">
                                    {t.staffArchived}
                                  </Badge>
                                )}
                              </>
                            ) : (
                              <Badge variant="secondary">{t.openShift}</Badge>
                            )}
                          </div>
                          {shift.note && (
                            <p className="break-words text-sm text-muted-foreground">
                              {shift.note}
                            </p>
                          )}
                        </div>
                        {canManage && (
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => setEditing({ shift })}
                            >
                              {t.editShift}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => setConfirm({ kind: "remove", id: shift.id })}
                            >
                              {t.removeShift}
                            </Button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="publication-history" className="space-y-2">
        <h2 id="publication-history" className="text-lg font-semibold">
          {t.history}
        </h2>
        {publications.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.noHistory}</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {publications.items.map((publication) => (
              <li
                key={publication.version}
                className="flex flex-wrap justify-between gap-2 p-3 text-sm"
              >
                <span className="font-medium">
                  {t.versionLabel} {publication.version}
                </span>
                <span>
                  {t.publishedAt} {formatInstant(publication.publishedAt, locale, period.timezone)}{" "}
                  · {publication.shiftCount} {t.shifts}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {editing && (
        <ShiftDialog
          period={period}
          shift={editing.shift}
          staff={data.staff}
          t={t}
          locale={locale}
          busy={busy}
          error={error}
          onClose={() => {
            setEditing(null);
            setError("");
            setIssue(null);
          }}
          onSave={(values) => {
            lastShift.current = values;
            saveShift(values);
          }}
          notice={
            issue && (
              <AssignmentIssueNotice
                issue={issue}
                periodId={period.id}
                timezone={period.timezone}
                locale={locale}
                busy={busy}
                onAcknowledge={() => lastShift.current && saveShift(lastShift.current, true)}
              />
            )
          }
        />
      )}
    </section>
  );
}
