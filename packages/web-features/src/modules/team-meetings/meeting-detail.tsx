import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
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
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import {
  TEAM_MEETINGS_LIMITS,
  type CopyTeamMeeting,
  type CreateTeamMeeting,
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

type Scope = "details" | "agenda" | "copy";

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
  const [notice, setNotice] = useState(false);
  const [editing, setEditing] = useState<{
    baseline: TeamMeetingDetail;
    values: MeetingFormValues;
  } | null>(null);
  const [staff, setStaff] = useState<TeamMeetingStaffOptions["items"]>();
  const [staffFailed, setStaffFailed] = useState(false);
  const [copying, setCopying] = useState<{ startsAt: string; title: string } | null>(null);
  const [copyInvalid, setCopyInvalid] = useState(false);
  const keys = useRef(new Map<string, string>());
  const load = useRef<AbortController>();

  useEffect(() => {
    const controller = new AbortController();
    load.current = controller;
    setLoading(true);
    setMeeting(undefined);
    setEditing(null);
    setCopying(null);
    setBusy(false);
    setFailure(null);
    setNotice(false);
    setLoadError("");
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
  }, [client, meetingId, revision]);

  /** Shows a newer version of the meeting and moves an open details form onto it. */
  function show(latest: TeamMeetingDetail) {
    setMeeting(latest);
    setEditing((draft) =>
      draft && latest.access.canEdit
        ? { baseline: latest, values: rebaseMeetingValues(draft.baseline, draft.values, latest) }
        : null
    );
    if (!latest.access.canEdit) {
      setCopying(null);
    }
  }

  /** Losing access, or the meeting itself, clears it from the screen. */
  function showFailure(scope: Scope, error: unknown): TeamMeetingsErrorKind {
    const kind = commandErrorKind(error);
    if (kind === "denied" || kind === "notFound") {
      setMeeting(undefined);
      setEditing(null);
      setCopying(null);
      setLoadError(kind);
    }
    setFailure({ scope, kind });
    return kind;
  }

  /**
   * Sends one command. A retry of the same command and input reuses its idempotency key, so a
   * repeated click or an unanswered request is applied once.
   */
  async function send(
    scope: Scope,
    signature: unknown,
    command: (key: string) => Promise<TeamMeetingDetail>
  ): Promise<TeamMeetingDetail | null> {
    const name = JSON.stringify(signature);
    const key = keys.current.get(name) ?? crypto.randomUUID();
    keys.current.set(name, key);
    const signal = load.current?.signal;
    setBusy(true);
    setFailure(null);
    setNotice(false);
    try {
      const result = await command(key);
      if (signal?.aborted) {
        return null;
      }
      keys.current.delete(name);
      return result;
    } catch (error: unknown) {
      if (!signal?.aborted && showFailure(scope, error) === "keyReused") {
        keys.current.delete(name);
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
    command: (key: string) => Promise<TeamMeetingDetail>
  ): Promise<boolean> {
    const updated = await send(scope, signature, command);
    if (updated) {
      show(updated);
      setNotice(true);
    }
    return updated !== null;
  }

  /** After a stale-version conflict: load the current meeting; entered values are kept. */
  async function reload() {
    const controller = new AbortController();
    load.current?.abort();
    load.current = controller;
    setBusy(true);
    try {
      const latest = await client.detail(meetingId, controller.signal);
      if (!controller.signal.aborted) {
        show(latest);
        setFailure(null);
      }
    } catch (error: unknown) {
      if (!controller.signal.aborted) {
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

  const { canEdit, canManage } = meeting.access;
  const errorOf = (scope: Scope) => (failure?.scope === scope ? failure.kind : "");

  function startEditing(current: TeamMeetingDetail) {
    setFailure(null);
    setNotice(false);
    setEditing({ baseline: current, values: meetingFormValues(current) });
    if (!staff || staffFailed) {
      loadStaff();
    }
  }

  /** Without the list the form still shows who attends, and offers to ask for it again. */
  function loadStaff() {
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

  return (
    <PageLayout aria-busy={busy}>
      <PageHeader
        title={meeting.title}
        subtitle={formatInstant(meeting.startsAt, locale)}
        back={{ to: basePath, label: t.back }}
        actions={
          canEdit && !editing ? (
            <>
              <Button disabled={busy} onClick={() => startEditing(meeting)}>
                {t.editDetails}
              </Button>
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
            </>
          ) : null
        }
      />
      {notice && !failure && (
        <p role="status" className="text-sm">
          {t.saved}
        </p>
      )}
      {detailsError && !editing && (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>{t[detailsError]}</p>
          {needsReload(detailsError) && (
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
      <MeetingAgenda
        t={t}
        client={client}
        meeting={meeting}
        busy={busy}
        error={errorOf("agenda")}
        run={(signature, command) => run("agenda", signature, command)}
        onReload={() => void reload()}
        onClearError={() => setFailure((current) => (current?.scope === "agenda" ? null : current))}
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
