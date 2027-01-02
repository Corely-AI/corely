import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  LoadingSkeleton,
} from "@corely/ui";
import { ConfirmDeleteDialog, PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import {
  TEAM_MEETINGS_LIMITS,
  type AgendaItemView,
  type CopyTeamMeeting,
  type CreateTeamMeeting,
  type MeetingActionList,
  type TeamMeetingDetail,
  type TeamMeetingStaffOptions,
} from "@corely/contracts";
import type { TeamMeetingsClient } from "./team-meetings-client";
import {
  commandErrorKind,
  fill,
  formatInstant,
  fromLocalInput,
  needsReload,
  statusOf,
  teamMeetingsCopy,
  toLocalInput,
  type TeamMeetingsErrorKind,
} from "./team-meetings-copy";
import { MeetingAgenda } from "./meeting-agenda";
import { ItemDecisions, type ItemTasks } from "./meeting-decisions";
import { MeetingDrafts } from "./meeting-drafts";
import { MeetingFollowUps, type TaskRequest } from "./meeting-follow-ups";
import { MeetingMinutes } from "./meeting-minutes";
import { MeetingPreviousActions } from "./meeting-previous-actions";
import {
  FormFields,
  MeetingForm,
  afterMeetingFieldEdit,
  meetingFormValues,
  meetingPeople,
  personName,
  rebaseMeetingValues,
  type MeetingFormValues,
} from "./meeting-form";

/** Where a failure is shown. `page` is the whole meeting; decisions report per agenda item. */
type Scope =
  | "details"
  | "agenda"
  | "copy"
  | "page"
  | "followUps"
  | "drafts"
  | "minutes"
  | `decisions:${string}`;

/** Organizer or manager, also once the meeting is closed. */
const organizes = (meeting: TeamMeetingDetail) => meeting.access.canCopy;

/** The same local time one week later, when that is still ahead. */
function nextWeek(startsAt: string): string {
  const next = new Date(startsAt);
  next.setDate(next.getDate() + 7);
  return next.getTime() > Date.now() ? toLocalInput(next) : "";
}

export function MeetingDetail({
  client,
  meetingId,
  locale = "en",
  basePath = "/team-meetings",
}: {
  client: TeamMeetingsClient;
  meetingId: string;
  locale?: string;
  basePath?: string;
}) {
  const t = teamMeetingsCopy(locale);
  const navigate = useNavigate();
  const [meeting, setMeeting] = useState<TeamMeetingDetail>();
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState<"denied" | "notFound" | "error" | "">("");
  const [failure, setFailure] = useState<{ scope: Scope; kind: TeamMeetingsErrorKind } | null>(
    null
  );
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [editing, setEditing] = useState<{
    baseline: TeamMeetingDetail;
    values: MeetingFormValues;
  } | null>(null);
  const [staff, setStaff] = useState<TeamMeetingStaffOptions["items"]>();
  const [staffFailed, setStaffFailed] = useState(false);
  const [copying, setCopying] = useState<{ startsAt: string; title: string } | null>(null);
  const [copyInvalid, setCopyInvalid] = useState(false);
  const [actions, setActions] = useState<MeetingActionList>();
  const [actionsFailed, setActionsFailed] = useState(false);
  const [taskRequest, setTaskRequest] = useState<TaskRequest | null>(null);
  const [confirming, setConfirming] = useState<"close" | "delete" | null>(null);
  const keys = useRef(new Map<string, string>());
  const load = useRef<AbortController>();

  /** Follow-up tasks are a request of their own: Tasks answers it, not the meeting record. */
  const loadActions = useCallback(
    async (signal: AbortSignal) => {
      setActionsFailed(false);
      try {
        const list = await client.actions(meetingId, signal);
        if (!signal.aborted) {
          setActions(list);
        }
      } catch {
        if (!signal.aborted) {
          setActions(undefined);
          setActionsFailed(true);
        }
      }
    },
    [client, meetingId]
  );

  useEffect(() => {
    const controller = new AbortController();
    load.current = controller;
    setLoading(true);
    setMeeting(undefined);
    setActions(undefined);
    setEditing(null);
    setCopying(null);
    setTaskRequest(null);
    setConfirming(null);
    setBusy(false);
    setFailure(null);
    setNotice("");
    setLoadError("");
    void loadActions(controller.signal);
    void client
      .detail(meetingId, controller.signal)
      .then((result) => !controller.signal.aborted && setMeeting(result))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setMeeting(undefined);
          const status = statusOf(error);
          setLoadError(
            status === 404 ? "notFound" : [401, 403].includes(status) ? "denied" : "error"
          );
        }
      })
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => load.current?.abort();
  }, [client, meetingId, revision, loadActions]);

  /** Shows a newer version of the meeting and moves an open details form onto it. */
  function show(latest: TeamMeetingDetail) {
    setMeeting(latest);
    setEditing((draft) =>
      draft && latest.access.canEdit
        ? { baseline: latest, values: rebaseMeetingValues(draft.baseline, draft.values, latest) }
        : null
    );
    if (!organizes(latest)) {
      setCopying(null);
    }
    setConfirming((current) =>
      (current === "close" && !latest.access.canClose) ||
      (current === "delete" && !latest.access.canDelete)
        ? null
        : current
    );
  }

  /** Losing access, or the meeting itself, clears it from the screen. */
  function showFailure(scope: Scope, error: unknown): TeamMeetingsErrorKind {
    const kind = commandErrorKind(error);
    if (kind === "denied" || kind === "notFound") {
      setMeeting(undefined);
      setEditing(null);
      setCopying(null);
      setConfirming(null);
      setLoadError(kind);
    }
    // A meeting that was closed meanwhile is explained once, on top of the reloaded meeting.
    setFailure({ scope: kind === "closed" ? "page" : scope, kind });
    return kind;
  }

  /**
   * Sends one command. A retry of the same command and input reuses its idempotency key, so a
   * repeated click or an unanswered request is applied once.
   */
  async function send<T>(
    scope: Scope,
    signature: unknown,
    command: (key: string) => Promise<T>
  ): Promise<T | null> {
    const name = JSON.stringify(signature);
    const key = keys.current.get(name) ?? crypto.randomUUID();
    keys.current.set(name, key);
    const signal = load.current?.signal;
    setBusy(true);
    setFailure(null);
    setNotice("");
    try {
      const result = await command(key);
      if (signal?.aborted) {
        return null;
      }
      keys.current.delete(name);
      return result;
    } catch (error: unknown) {
      if (signal?.aborted) {
        return null;
      }
      const kind = showFailure(scope, error);
      if (kind === "keyReused" || kind === "closed") {
        keys.current.delete(name);
      }
      if (kind === "closed" || (scope === "minutes" && kind === "conflict")) {
        // The change can no longer be made, or the minutes were written against an earlier
        // state of the record: show the meeting as it is now. What was typed is kept.
        void reload(true);
      } else if (
        signal &&
        ["tasksUnavailable", "taskLinkRefused", "actionAlreadyLinked"].includes(kind)
      ) {
        // What Tasks allows or holds differs from what is shown here.
        void loadActions(signal);
      }
      return null;
    } finally {
      if (!signal?.aborted) {
        setBusy(false);
      }
    }
  }

  /** A command that answers with this meeting at its new version. */
  async function run(
    scope: Scope,
    signature: unknown,
    command: (key: string) => Promise<TeamMeetingDetail>,
    message = t.saved
  ): Promise<boolean> {
    const updated = await send(scope, signature, command);
    if (updated) {
      show(updated);
      setNotice(message);
    }
    return updated !== null;
  }

  /**
   * A follow-up command answers with the tasks, not with the meeting, although linking a task
   * advances the meeting's version. The meeting is read again so that the next change is not
   * refused as out of date.
   */
  async function runAction(
    signature: unknown,
    command: (key: string) => Promise<MeetingActionList>,
    message: string
  ): Promise<boolean> {
    const list = await send("followUps", signature, command);
    if (!list) {
      return false;
    }
    setActions(list);
    setActionsFailed(false);
    setNotice(message);
    await refresh();
    return true;
  }

  /** Reads the meeting again after a command that advanced its version without returning it. */
  async function refresh() {
    const signal = load.current?.signal;
    if (!signal) {
      return;
    }
    setBusy(true);
    try {
      const latest = await client.detail(meetingId, signal);
      if (!signal.aborted) {
        show(latest);
      }
    } catch (error: unknown) {
      // The change is saved. Only lost access is shown now; a later change offers the reload.
      if (!signal.aborted && ["denied", "notFound"].includes(commandErrorKind(error))) {
        showFailure("page", error);
      }
    } finally {
      if (!signal.aborted) {
        setBusy(false);
      }
    }
  }

  /**
   * Loads the current meeting and its follow-up tasks; entered values are kept. Used after a
   * stale-version conflict, and with `keepFailure` when the meeting turned out to be closed.
   */
  async function reload(keepFailure = false) {
    const controller = new AbortController();
    load.current?.abort();
    load.current = controller;
    setBusy(true);
    void loadActions(controller.signal);
    try {
      const latest = await client.detail(meetingId, controller.signal);
      if (!controller.signal.aborted) {
        show(latest);
        if (!keepFailure) {
          setFailure(null);
        }
      }
    } catch (error: unknown) {
      const lost = ["denied", "notFound"].includes(commandErrorKind(error));
      if (!controller.signal.aborted && (!keepFailure || lost)) {
        showFailure(failure?.scope ?? "details", error);
      }
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false);
      }
    }
  }

  if (loading && !meeting) {
    return (
      <PageLayout>
        <LoadingSkeleton variant="detail" label={t.loading} withHeading />
      </PageLayout>
    );
  }
  if (!meeting) {
    return (
      <PageLayout>
        <PageHeader title={t.title} back={{ to: basePath, label: t.back }} />
        <div className="space-y-3" role="alert">
          <p>
            {loadError === "denied" ? t.denied : loadError === "notFound" ? t.notFound : t.error}
          </p>
          {loadError === "error" && (
            <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
              {t.retry}
            </Button>
          )}
        </div>
      </PageLayout>
    );
  }

  const { canEdit, canManage, canClose, canDelete } = meeting.access;
  const errorOf = (scope: Scope) => (failure?.scope === scope ? failure.kind : "");
  const clearError = (scope: Scope) =>
    setFailure((current) => (current?.scope === scope ? null : current));

  /**
   * Active staff, for the participants of the meeting and the assignee of a task. Without the
   * list the form still shows who attends, and offers to ask for it again.
   */
  function loadStaff() {
    if (staff && !staffFailed) {
      return;
    }
    setStaff(undefined);
    setStaffFailed(false);
    void client
      .staffOptions()
      .then((result) => setStaff(result.items))
      .catch(() => {
        setStaff([]);
        setStaffFailed(true);
      });
  }

  function startEditing(current: TeamMeetingDetail) {
    setFailure(null);
    setNotice("");
    setEditing({ baseline: current, values: meetingFormValues(current) });
    loadStaff();
  }

  function close(version: number) {
    void run(
      "page",
      ["meeting.close", version],
      (key) => client.close(meetingId, version, key),
      t.closedNotice
    );
  }

  async function remove(version: number) {
    const deleted = await send("page", ["meeting.delete", version], (key) =>
      client.remove(meetingId, version, key)
    );
    if (deleted) {
      toast.success(t.meetingDeleted);
      navigate(basePath);
    }
  }

  const itemTasks: ItemTasks | undefined = actions && {
    count: (origin) =>
      actions.items.filter((action) =>
        "decisionId" in origin
          ? action.decisionId === origin.decisionId
          : action.agendaItemId === origin.agendaItemId
      ).length,
    create: actions.access.canCreate
      ? (origin, openerId) => setTaskRequest({ origin, openerId })
      : undefined,
  };
  const hasRecords = (item: AgendaItemView) =>
    meeting.decisions.some((decision) => decision.agendaItemId === item.id) ||
    Boolean(actions?.items.some((action) => action.agendaItemId === item.id));

  async function save(fields: CreateTeamMeeting) {
    if (!editing) {
      return;
    }
    const body = { ...fields, expectedVersion: editing.baseline.version };
    if (
      await run("details", ["meeting.update", body], (key) => client.update(meetingId, body, key))
    ) {
      setEditing(null);
    }
  }

  async function copy(event: FormEvent) {
    event.preventDefault();
    const startsAt = copying && fromLocalInput(copying.startsAt);
    setCopyInvalid(!startsAt);
    if (!copying || !startsAt) {
      return;
    }
    const title = copying.title.trim();
    const body: CopyTeamMeeting = { startsAt, ...(title ? { title } : {}) };
    const next = await send("copy", ["meeting.copy", body], (key) =>
      client.copy(meetingId, body, key)
    );
    if (next) {
      navigate(`${basePath}/${next.id}`);
    }
  }

  const copyKind = errorOf("copy");
  const copyError = copyInvalid ? t.invalidCopy : copyKind ? t[copyKind] : "";
  const detailsError = errorOf("details");
  const pageError = errorOf("page") || (editing ? "" : detailsError);
  const closed = meeting.status === "CLOSED";

  return (
    <PageLayout aria-busy={busy}>
      <PageHeader
        title={meeting.title}
        subtitle={formatInstant(meeting.startsAt, locale)}
        back={{ to: basePath, label: t.back }}
        actions={
          !editing && (organizes(meeting) || canClose) ? (
            <>
              {canEdit && (
                <Button disabled={busy} onClick={() => startEditing(meeting)}>
                  {t.editDetails}
                </Button>
              )}
              {organizes(meeting) && (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setFailure(null);
                    setCopyInvalid(false);
                    setCopying({ startsAt: nextWeek(meeting.startsAt), title: "" });
                  }}
                >
                  {t.startNext}
                </Button>
              )}
              {canClose && (
                <Button variant="outline" disabled={busy} onClick={() => setConfirming("close")}>
                  {t.closeMeeting}
                </Button>
              )}
              {canDelete && (
                <Button variant="outline" disabled={busy} onClick={() => setConfirming("delete")}>
                  {t.deleteMeeting}
                </Button>
              )}
            </>
          ) : null
        }
      />
      {closed && (
        <div className="max-w-3xl space-y-2 rounded-lg border bg-muted/40 p-4 text-sm">
          <Badge variant="secondary">{t.statusClosed}</Badge>
          <p>
            {meeting.closedAt &&
              `${fill(t.closedOn, { date: formatInstant(meeting.closedAt, locale) })} `}
            {t.closedExplanation}
          </p>
        </div>
      )}
      {notice && !failure && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      {pageError && (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>{t[pageError]}</p>
          {needsReload(pageError) && (
            <Button variant="outline" disabled={busy} onClick={() => void reload()}>
              {t.reload}
            </Button>
          )}
        </div>
      )}
      {editing ? (
        <MeetingForm
          t={t}
          values={editing.values}
          onChange={(values) => {
            setFailure((current) =>
              current?.scope === "details" && !afterMeetingFieldEdit(current.kind) ? null : current
            );
            setEditing({ ...editing, values });
          }}
          people={staff && meetingPeople(staff, meeting)}
          canChooseOrganizer={canManage}
          currentOrganizerId={meeting.organizer.staffId}
          currentStartsAt={editing.baseline.startsAt}
          onRetryStaff={staffFailed ? loadStaff : undefined}
          busy={busy}
          error={detailsError}
          submitLabel={t.save}
          onSubmit={(fields) => void save(fields)}
          onCancel={() => {
            setEditing(null);
            setFailure(null);
          }}
          onReload={() => void reload()}
        />
      ) : (
        <section aria-labelledby="meeting-details" className="max-w-3xl space-y-3">
          <h2 id="meeting-details" className="text-lg font-semibold">
            {t.details}
          </h2>
          <dl className="grid gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">{t.when}</dt>
              <dd>
                <time dateTime={meeting.startsAt}>{formatInstant(meeting.startsAt, locale)}</time>
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">{t.durationLabel}</dt>
              <dd>
                {meeting.durationMinutes === null
                  ? t.notSet
                  : fill(t.minutes, { minutes: meeting.durationMinutes })}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">{t.organizer}</dt>
              <dd className="flex flex-wrap items-center gap-2 break-words">
                {personName(t, meeting.organizer)}
                {meeting.organizer.archived && <Badge variant="outline">{t.archived}</Badge>}
              </dd>
            </div>
            {meeting.previousMeetingId && (
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">{t.series}</dt>
                <dd>
                  <Link
                    className="text-primary underline"
                    to={`${basePath}/${meeting.previousMeetingId}`}
                  >
                    {t.previousMeeting}
                  </Link>
                </dd>
              </div>
            )}
            <div className="min-w-0 sm:col-span-2">
              <dt className="text-xs text-muted-foreground">
                {t.participants} ({meeting.participants.length})
              </dt>
              <dd>
                <ul className="flex flex-wrap gap-x-4 gap-y-1">
                  {meeting.participants.map((person) => (
                    <li key={person.staffId} className="flex items-center gap-2 break-words">
                      {personName(t, person)}
                      {person.archived && <Badge variant="outline">{t.archived}</Badge>}
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          </dl>
        </section>
      )}
      {meeting.previousMeetingId && (
        <MeetingPreviousActions
          t={t}
          locale={locale}
          client={client}
          meetingId={meeting.id}
          basePath={basePath}
        />
      )}
      {meeting.access.assistance && !closed && (
        <MeetingDrafts
          t={t}
          locale={locale}
          client={client}
          meeting={meeting}
          basePath={basePath}
          canCreateTask={Boolean(actions?.access.canCreate)}
          busy={busy}
          error={errorOf("drafts")}
          run={(signature, command) => run("drafts", signature, command)}
          onCreateTask={setTaskRequest}
          onReload={() => void reload()}
          onClearError={() => clearError("drafts")}
        />
      )}
      <MeetingAgenda
        t={t}
        client={client}
        meeting={meeting}
        busy={busy}
        error={errorOf("agenda")}
        run={(signature, command) => run("agenda", signature, command)}
        onReload={() => void reload()}
        onClearError={() => clearError("agenda")}
        hasRecords={hasRecords}
        records={(item) => (
          <ItemDecisions
            t={t}
            locale={locale}
            client={client}
            meeting={meeting}
            item={item}
            busy={busy}
            error={errorOf(`decisions:${item.id}`)}
            run={(signature, command) => run(`decisions:${item.id}`, signature, command)}
            onReload={() => void reload()}
            onClearError={() => clearError(`decisions:${item.id}`)}
            tasks={itemTasks}
          />
        )}
      />
      <MeetingFollowUps
        t={t}
        locale={locale}
        client={client}
        meeting={meeting}
        actions={actions}
        failed={actionsFailed}
        busy={busy}
        error={errorOf("followUps")}
        staff={staff}
        request={taskRequest}
        run={runAction}
        onNeedStaff={loadStaff}
        onRetry={() => {
          if (load.current) {
            void loadActions(load.current.signal);
          }
        }}
        onReload={() => void reload()}
        onClearError={() => clearError("followUps")}
      />
      <MeetingMinutes
        t={t}
        locale={locale}
        client={client}
        meeting={meeting}
        actions={actions}
        actionsFailed={actionsFailed}
        busy={busy}
        error={errorOf("minutes")}
        run={(signature, command) => send("minutes", signature, command)}
        onSent={() => void refresh()}
        onReload={() => void reload()}
        onClearError={() => clearError("minutes")}
      />
      <ConfirmDeleteDialog
        trigger={null}
        open={confirming === "close"}
        onOpenChange={(next) => !next && setConfirming(null)}
        title={t.closeTitle}
        description={t.closeConfirm}
        confirmLabel={t.closeMeeting}
        cancelLabel={t.cancel}
        onConfirm={() => {
          setConfirming(null);
          close(meeting.version);
        }}
      />
      <ConfirmDeleteDialog
        trigger={null}
        open={confirming === "delete"}
        onOpenChange={(next) => !next && setConfirming(null)}
        title={t.deleteTitle}
        description={fill(t.deleteConfirm, { title: meeting.title })}
        confirmLabel={t.deleteMeeting}
        cancelLabel={t.cancel}
        onConfirm={() => {
          setConfirming(null);
          void remove(meeting.version);
        }}
      />
      <Dialog
        open={copying !== null}
        onOpenChange={(open) => {
          if (!open && !busy) {
            setCopying(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.startNext}</DialogTitle>
            <DialogDescription>{t.startNextHint}</DialogDescription>
          </DialogHeader>
          {copying && (
            <form className="grid gap-4" onSubmit={(event) => void copy(event)} noValidate>
              <FormFields saving={busy}>
                <div className="grid gap-1">
                  <Label htmlFor="meeting-copy-starts-at">{t.copyStartsAt}</Label>
                  <Input
                    id="meeting-copy-starts-at"
                    type="datetime-local"
                    value={copying.startsAt}
                    onChange={(event) => {
                      setCopyInvalid(false);
                      setCopying({ ...copying, startsAt: event.target.value });
                    }}
                  />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor="meeting-copy-title">{t.copyTitle}</Label>
                  <Input
                    id="meeting-copy-title"
                    maxLength={TEAM_MEETINGS_LIMITS.titleMax}
                    placeholder={meeting.title}
                    value={copying.title}
                    onChange={(event) => setCopying({ ...copying, title: event.target.value })}
                  />
                </div>
                {copyError && (
                  <p role="alert" className="text-sm text-destructive">
                    {copyError}
                  </p>
                )}
                <DialogFooter className="gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setCopying(null)}
                  >
                    {t.cancel}
                  </Button>
                  <Button type="submit" disabled={busy}>
                    {t.startNext}
                  </Button>
                </DialogFooter>
              </FormFields>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </PageLayout>
  );
}
