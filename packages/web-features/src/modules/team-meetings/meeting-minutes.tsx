import { useEffect, useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Label,
  Textarea,
} from "@corely/ui";
import {
  TEAM_MEETINGS_LIMITS,
  type MeetingActionList,
  type MeetingMinutesNotReachedReason,
  type MeetingMinutesOverview,
  type TeamMeetingDetail,
  type TeamMeetingPerson,
} from "@corely/contracts";
import type { TeamMeetingsClient } from "./team-meetings-client";
import {
  fill,
  formatInstant,
  needsReload,
  type TeamMeetingsCopy,
  type TeamMeetingsErrorKind,
} from "./team-meetings-copy";
import { FormFields, personName } from "./meeting-form";
import { composeMinutesText } from "./minutes-text";

/** Sends the minutes; a retry of the same signature reuses its idempotency key. */
export type RunMinutesCommand = (
  signature: unknown,
  send: (key: string) => Promise<MeetingMinutesOverview>
) => Promise<MeetingMinutesOverview | null>;

interface MinutesDraft {
  text: string;
  /** The version of the meeting the text was put together from. */
  composedVersion: number;
  /** The follow-up tasks could not be loaded when the text was put together. */
  withoutTasks: boolean;
  /** Some follow-up tasks are left out because this person cannot see them in Tasks. */
  hiddenTasks: boolean;
}

const maxLength = TEAM_MEETINGS_LIMITS.minutesTextMax;

/**
 * The minutes of a meeting. Every reader of a closed meeting sees what was sent. The organizer
 * or a meeting manager prepares a text from the record, edits it, sees who will and who will not
 * be notified, and sends exactly that text after confirming. There is no way to add recipients:
 * the server notifies the participants of the meeting and nobody else.
 */
export function MeetingMinutes({
  t,
  locale,
  client,
  meeting,
  actions,
  actionsFailed,
  busy,
  error,
  run,
  onSent,
  onReload,
  onClearError,
}: {
  t: TeamMeetingsCopy;
  locale: string;
  client: TeamMeetingsClient;
  meeting: TeamMeetingDetail;
  /** Follow-up tasks as Tasks reports them; `undefined` while loading and after a failed load. */
  actions: MeetingActionList | undefined;
  actionsFailed: boolean;
  busy: boolean;
  /** The failure of the last attempt to send. */
  error: TeamMeetingsErrorKind | "";
  run: RunMinutesCommand;
  /** Sending advanced the version of the meeting: the page reads it again. */
  onSent: () => void;
  onReload: () => void;
  onClearError: () => void;
}) {
  const [overview, setOverview] = useState<MeetingMinutesOverview>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [draft, setDraft] = useState<MinutesDraft | null>(null);
  const [invalid, setInvalid] = useState(false);
  const [confirming, setConfirming] = useState(false);
  /** What the overview on screen was loaded for, so it is not requested twice. */
  const loaded = useRef<{ version: number; revision: number } | null>(null);
  const reloadedFor = useRef(0);
  // The page's reload is a new function on every render; the effect below uses the latest one.
  const reload = useRef(onReload);
  reload.current = onReload;
  const field = useRef<HTMLTextAreaElement>(null);
  const closed = meeting.status === "CLOSED";
  const version = meeting.version;

  // Read with the meeting and again whenever the meeting on screen changes: the recipients and
  // the version to send against belong to one state of the record.
  useEffect(() => {
    if (!closed) {
      return;
    }
    if (loaded.current?.version === version && loaded.current.revision === revision) {
      return;
    }
    const controller = new AbortController();
    setFailed(false);
    void client
      .minutes(meeting.id, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) {
          return;
        }
        loaded.current = { version: result.meetingVersion, revision };
        setOverview(result);
        // Someone changed the meeting since it was loaded here: show what it is now.
        if (result.meetingVersion > version && reloadedFor.current !== result.meetingVersion) {
          reloadedFor.current = result.meetingVersion;
          reload.current();
        }
      })
      .catch(() => !controller.signal.aborted && setFailed(true));
    return () => controller.abort();
  }, [client, meeting.id, closed, version, revision]);

  // Refused for a reason the overview shows: who can be notified, and how often it was sent.
  useEffect(() => {
    if (error === "noMinutesRecipients" || error === "minutesLimit") {
      setRevision((value) => value + 1);
    }
  }, [error]);

  // Opening the text moves the keyboard into it; closing it returns to the control that opened it.
  const composing = draft !== null;
  const wasComposing = useRef(false);
  useEffect(() => {
    if (composing) {
      field.current?.focus();
    } else if (wasComposing.current) {
      document.getElementById("minutes-prepare")?.focus();
    }
    wasComposing.current = composing;
  }, [composing]);

  if (!closed) {
    // Whoever may close the meeting may send its minutes afterwards: the organizer and managers.
    return meeting.access.canClose ? (
      <section aria-labelledby="meeting-minutes" className="max-w-3xl space-y-3">
        <h2 id="meeting-minutes" className="text-lg font-semibold">
          {t.minutesTitle}
        </h2>
        <p className="text-sm text-muted-foreground">{t.minutesOpenHint}</p>
      </section>
    ) : null;
  }

  const name = (person: TeamMeetingPerson) =>
    personName(t, person) + (person.archived ? ` (${t.archived})` : "");
  const reasons: Record<MeetingMinutesNotReachedReason, string> = {
    archived: t.minutesReasonArchived,
    "no-account": t.minutesReasonNoAccount,
    "no-access": t.minutesReasonNoAccess,
  };
  const canSend = Boolean(overview?.access.canSend);
  const inSync = overview?.meetingVersion === version;
  const limitReached = (overview?.sent.length ?? 0) >= TEAM_MEETINGS_LIMITS.minutesPerMeeting;
  const recipients = overview?.recipients ?? [];
  const notReached = overview?.notReached ?? [];
  const text = draft?.text.trim() ?? "";
  const tooLong = text.length > maxLength;

  function prepare() {
    onClearError();
    setInvalid(false);
    setDraft({
      text: composeMinutesText({ t, locale, meeting, actions }),
      composedVersion: version,
      withoutTasks: !actions,
      hiddenTasks: Boolean(
        actions?.items.some((action) => action.task.availability === "unavailable")
      ),
    });
  }

  function cancel() {
    onClearError();
    setInvalid(false);
    setConfirming(false);
    setDraft(null);
  }

  function review(event: FormEvent) {
    event.preventDefault();
    setInvalid(!text);
    if (text && !tooLong && inSync && recipients.length > 0) {
      setConfirming(true);
    }
  }

  async function send() {
    setConfirming(false);
    if (!overview || !text) {
      return;
    }
    const body = { text, expectedVersion: overview.meetingVersion };
    const result = await run(["minutes.send", body], (key) =>
      client.sendMinutes(meeting.id, body, key)
    );
    if (result) {
      loaded.current = { version: result.meetingVersion, revision };
      setOverview(result);
      setDraft(null);
      toast.success(t.minutesSent);
      onSent();
    }
  }

  // After a conflict the page has already loaded the meeting again; the text stays as typed.
  const stale = draft !== null && (error === "conflict" || draft.composedVersion !== version);
  const refused = error && error !== "conflict" ? error : "";
  const sendLabel =
    recipients.length === 1
      ? t.sendMinutesToOne
      : fill(t.sendMinutesToMany, { count: recipients.length });

  const composer = draft && canSend && (
    <form
      aria-label={t.prepareMinutes}
      className="grid gap-4 rounded-lg border p-4"
      onSubmit={review}
      noValidate
    >
      <FormFields saving={busy}>
        <p className="text-sm text-muted-foreground">{t.minutesPrepareHint}</p>
        {draft.withoutTasks && <p className="text-sm">{t.minutesTasksMissing}</p>}
        {draft.hiddenTasks && <p className="text-sm">{t.minutesTasksHidden}</p>}
        <div className="grid gap-1">
          <Label htmlFor="minutes-text">{t.minutesText}</Label>
          <Textarea
            id="minutes-text"
            ref={field}
            rows={16}
            maxLength={maxLength}
            aria-describedby="minutes-text-length"
            className="min-h-64"
            value={draft.text}
            onChange={(event) => {
              setInvalid(false);
              if (error && !needsReload(error)) {
                onClearError();
              }
              setDraft({ ...draft, text: event.target.value });
            }}
          />
          <p id="minutes-text-length" className="text-xs text-muted-foreground">
            {fill(t.minutesLength, { count: text.length, max: maxLength })}
          </p>
        </div>
        <div className="grid gap-4 rounded-lg border bg-muted/40 p-4 text-sm sm:grid-cols-2">
          <div className="min-w-0 space-y-1">
            <h3 id="minutes-recipients" className="font-medium">
              {fill(t.minutesRecipients, { count: recipients.length })}
            </h3>
            <ul aria-labelledby="minutes-recipients" className="space-y-1 break-words">
              {recipients.map((person) => (
                <li key={person.staffId}>{name(person)}</li>
              ))}
            </ul>
          </div>
          {notReached.length > 0 && (
            <div className="min-w-0 space-y-1">
              <h3 id="minutes-not-reached" className="font-medium">
                {fill(t.minutesNotReached, { count: notReached.length })}
              </h3>
              <ul aria-labelledby="minutes-not-reached" className="space-y-1 break-words">
                {notReached.map(({ person, reason }) => (
                  <li key={person.staffId}>
                    {personName(t, person)} — {reasons[reason]}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-muted-foreground sm:col-span-2">
            {recipients.length > 0 ? t.minutesDeliveryHint : t.noMinutesRecipients}
          </p>
        </div>
        {(invalid || tooLong || stale || refused) && (
          <div role="alert" className="space-y-2 text-sm text-destructive">
            {invalid && <p>{t.invalidMinutes}</p>}
            {tooLong && <p>{fill(t.minutesTooLong, { max: maxLength })}</p>}
            {stale && <p>{t.minutesStale}</p>}
            {refused && <p>{refused === "notClosed" ? t.minutesNotClosed : t[refused]}</p>}
            {refused && needsReload(refused) && (
              <Button type="button" variant="outline" disabled={busy} onClick={onReload}>
                {t.reload}
              </Button>
            )}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy || tooLong || !inSync || recipients.length === 0}>
            {t.sendMinutes}
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
            {t.cancel}
          </Button>
        </div>
      </FormFields>
    </form>
  );

  return (
    <section aria-labelledby="meeting-minutes" className="max-w-3xl space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="meeting-minutes" className="text-lg font-semibold">
          {t.minutesTitle}
        </h2>
        {canSend && !draft && !limitReached && (
          <Button
            id="minutes-prepare"
            // The text is put together from the tasks too, so it waits for them.
            disabled={busy || !inSync || (!actions && !actionsFailed)}
            onClick={prepare}
          >
            {t.prepareMinutes}
          </Button>
        )}
      </div>
      {failed && (
        <div role="alert" className="space-y-2 text-sm">
          <p>{t.minutesFailed}</p>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => setRevision((value) => value + 1)}
          >
            {t.retry}
          </Button>
        </div>
      )}
      {!overview && !failed && (
        <p role="status" className="text-sm text-muted-foreground">
          {t.minutesLoading}
        </p>
      )}
      {/* The page reloads by itself when the record moved on; this is the way out if that failed. */}
      {canSend && overview && overview.meetingVersion > version && !busy && (
        <div role="status" className="space-y-2 text-sm text-muted-foreground">
          <p>{t.minutesBehind}</p>
          <Button type="button" variant="outline" onClick={onReload}>
            {t.reload}
          </Button>
        </div>
      )}
      {overview && (
        <>
          {canSend && limitReached && !draft && (
            <p className="text-sm text-muted-foreground">{t.minutesLimit}</p>
          )}
          {composer}
          {!composer && refused && (
            <p role="alert" className="text-sm text-destructive">
              {refused === "notClosed" ? t.minutesNotClosed : t[refused]}
            </p>
          )}
          {overview.sent.length === 0 ? (
            <p className="rounded-lg border p-4 text-sm text-muted-foreground">{t.minutesNone}</p>
          ) : (
            <ul aria-label={t.minutesTitle} className="space-y-3">
              {[...overview.sent].reverse().map((sent, index) => {
                const date = formatInstant(sent.sentAt, locale);
                return (
                  <li key={sent.id} className="rounded-lg border p-4">
                    <details open={index === 0}>
                      <summary className="cursor-pointer break-words text-sm font-medium">
                        {sent.sentBy
                          ? fill(t.minutesSentBy, { name: name(sent.sentBy), date })
                          : fill(t.minutesSentByManager, { date })}
                      </summary>
                      <div className="mt-3 space-y-2">
                        <p className="break-words text-xs text-muted-foreground">
                          {fill(t.minutesSentTo, {
                            count: sent.recipients.length,
                            names: sent.recipients.map(name).join(", "),
                          })}
                        </p>
                        <p className="whitespace-pre-wrap break-words text-sm">{sent.text}</p>
                      </div>
                    </details>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.sendMinutesTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {fill(t.sendMinutesConfirm, { names: recipients.map(name).join(", ") })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t.cancel}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void send()}>{sendLabel}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
