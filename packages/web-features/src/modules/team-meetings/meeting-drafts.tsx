import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Badge, Button } from "@corely/ui";
import type {
  DraftedAction,
  DraftedAgendaItem,
  DraftedDecision,
  DraftSourceNote,
  TeamMeetingDetail,
} from "@corely/contracts";
import type { TeamMeetingsClient } from "./team-meetings-client";
import {
  commandErrorKind,
  fill,
  formatInstant,
  needsReload,
  type TeamMeetingsCopy,
  type TeamMeetingsErrorKind,
} from "./team-meetings-copy";
import type { RunMeetingCommand } from "./meeting-agenda";
import type { TaskRequest } from "./meeting-follow-ups";

/** A drafted entry with a key that stays the same while other entries leave the draft. */
interface Entry<T> {
  key: string;
  value: T;
}
/** Why there is no draft: nothing to draft from, or assistance could not be used. */
type Note = "insufficient" | "unavailable";
type Pending = { status: "idle" } | { status: "loading" } | { status: "note"; note: Note };
type AgendaState =
  | Pending
  | {
      status: "drafted";
      sourceMeetingId: string;
      generatedAt: string;
      items: Entry<DraftedAgendaItem>[];
    };
type MinutesState =
  | Pending
  | {
      status: "drafted";
      generatedAt: string;
      decisions: Entry<DraftedDecision>[];
      actions: Entry<DraftedAction>[];
    };

/** Never reused, so a task form opened from an earlier draft cannot remove an entry of a new one. */
const keyed = <T,>(prefix: string, values: readonly T[]): Entry<T>[] =>
  values.map((value) => ({ key: `${prefix}-${crypto.randomUUID()}`, value }));
const without = <T,>(entries: Entry<T>[], key: string) =>
  entries.filter((entry) => entry.key !== key);

/**
 * Moves the keyboard with a draft: to its heading when it opens or an entry leaves it, and back
 * to the control that asked for it once it is closed. `count` is negative while it is closed.
 */
function usePanelFocus(count: number, headingId: string, buttonId: string) {
  const before = useRef(count);
  useEffect(() => {
    const previous = before.current;
    before.current = count;
    if (count >= 0 && count !== previous) {
      document.getElementById(headingId)?.focus();
    } else if (count < 0 && previous >= 0) {
      document.getElementById(buttonId)?.focus();
    }
  }, [count, headingId, buttonId]);
}

/**
 * Suggestions from assistance for an open meeting. A draft lives only in this component: it is
 * shown, and nothing of it is saved or sent anywhere. An entry becomes part of the record only
 * when the person adds it, through the same request as entering it by hand, which applies the
 * usual permission, state and version checks. A drafted task only fills in the title of the
 * normal task form. Without assistance this component is not rendered at all.
 */
export function MeetingDrafts({
  t,
  locale,
  client,
  meeting,
  basePath,
  canCreateTask,
  busy,
  error,
  run,
  onCreateTask,
  onReload,
  onClearError,
}: {
  t: TeamMeetingsCopy;
  locale: string;
  client: TeamMeetingsClient;
  meeting: TeamMeetingDetail;
  basePath: string;
  /** Decided by Tasks; false while the follow-up tasks are not loaded. */
  canCreateTask: boolean;
  busy: boolean;
  /** The failure of the last entry that was added from a draft. */
  error: TeamMeetingsErrorKind | "";
  run: RunMeetingCommand;
  /** Opens the normal task form with the title filled in. */
  onCreateTask: (request: TaskRequest) => void;
  onReload: () => void;
  onClearError: () => void;
}) {
  const [agenda, setAgenda] = useState<AgendaState>({ status: "idle" });
  const [minutes, setMinutes] = useState<MinutesState>({ status: "idle" });
  const requests = useRef<AbortController>();
  const { canEdit, canPropose, canRecordDecisions } = meeting.access;
  // An agenda draft is made from the previous meeting, so there is none to ask for without one.
  const canDraftAgenda = (canEdit || canPropose) && Boolean(meeting.previousMeetingId);
  const canDraftMinutes = canRecordDecisions || canCreateTask;

  useEffect(() => {
    const controller = new AbortController();
    requests.current = controller;
    return () => controller.abort();
  }, []);

  usePanelFocus(
    agenda.status === "drafted" ? agenda.items.length : -1,
    "draft-agenda-title",
    "draft-agenda-button"
  );
  usePanelFocus(
    minutes.status === "drafted" ? minutes.decisions.length + minutes.actions.length : -1,
    "draft-minutes-title",
    "draft-minutes-button"
  );

  /** A failed request is not a dead end: the person is told to carry on by hand. */
  function failed(cause: unknown): Pending {
    if (["closed", "denied", "notFound"].includes(commandErrorKind(cause))) {
      // The meeting on screen is out of date; reloading shows what it is now.
      onReload();
      return { status: "idle" };
    }
    return { status: "note", note: "unavailable" };
  }

  async function draftAgenda() {
    const signal = requests.current?.signal;
    onClearError();
    setAgenda({ status: "loading" });
    let next: AgendaState;
    try {
      const draft = await client.draftAgenda(meeting.id, signal);
      next =
        draft.status !== "drafted"
          ? { status: "note", note: draft.status }
          : draft.items.length === 0
            ? { status: "note", note: "insufficient" }
            : {
                status: "drafted",
                sourceMeetingId: draft.sourceMeetingId,
                generatedAt: draft.generatedAt,
                items: keyed("item", draft.items),
              };
    } catch (cause: unknown) {
      if (signal?.aborted) {
        return;
      }
      next = failed(cause);
    }
    if (!signal?.aborted) {
      setAgenda(next);
    }
  }

  async function draftMinutes() {
    const signal = requests.current?.signal;
    onClearError();
    setMinutes({ status: "loading" });
    let next: MinutesState;
    try {
      const draft = await client.draftMinutes(meeting.id, signal);
      next =
        draft.status !== "drafted"
          ? { status: "note", note: draft.status }
          : draft.decisions.length + draft.actions.length === 0
            ? { status: "note", note: "insufficient" }
            : {
                status: "drafted",
                generatedAt: draft.generatedAt,
                decisions: keyed("decision", draft.decisions),
                actions: keyed("task", draft.actions),
              };
    } catch (cause: unknown) {
      if (signal?.aborted) {
        return;
      }
      next = failed(cause);
    }
    if (!signal?.aborted) {
      setMinutes(next);
    }
  }

  /** Takes one entry out of the draft; the draft closes with its last entry. */
  function dropItem(key: string) {
    setAgenda((current) => {
      if (current.status !== "drafted") {
        return current;
      }
      const items = without(current.items, key);
      return items.length ? { ...current, items } : { status: "idle" };
    });
  }
  function dropMinutesEntry(key: string) {
    setMinutes((current) => {
      if (current.status !== "drafted") {
        return current;
      }
      const decisions = without(current.decisions, key);
      const actions = without(current.actions, key);
      return decisions.length + actions.length
        ? { ...current, decisions, actions }
        : { status: "idle" };
    });
  }
  function discard(drop: () => void) {
    onClearError();
    drop();
  }

  /** The same request as adding the item by hand. */
  async function addItem({ key, value }: Entry<DraftedAgendaItem>) {
    const fields = {
      title: value.title,
      ownerStaffId: null,
      notes: value.notes?.trim() || null,
      link: null,
    };
    if (await run(["agenda.add", fields], (id) => client.addItem(meeting.id, fields, id))) {
      dropItem(key);
    }
  }

  /** The same request as recording the decision by hand. */
  async function recordDecision({ key, value }: Entry<DraftedDecision>) {
    const body = { agendaItemId: value.agendaItemId, text: value.text };
    if (
      await run(["decision.record", body.agendaItemId, body.text], (id) =>
        client.recordDecision(meeting.id, body, id)
      )
    ) {
      dropMinutesEntry(key);
    }
  }

  if (!canDraftAgenda && !canDraftMinutes) {
    return null;
  }

  const acceptedItem = (agendaItemId: string) =>
    meeting.agenda.some((item) => item.id === agendaItemId && item.state === "ACCEPTED");

  const note = (state: Pending, needs: string) =>
    state.status === "loading" ? (
      <p role="status" className="text-sm text-muted-foreground">
        {t.drafting}
      </p>
    ) : state.status === "note" ? (
      <p role="status" className="rounded-lg border p-4 text-sm text-muted-foreground">
        {state.note === "unavailable" ? t.draftUnavailable : `${t.draftNothing} ${needs}`}
      </p>
    ) : null;

  const failure = error && (
    <div role="alert" className="space-y-2 text-sm text-destructive">
      <p>{t[error]}</p>
      {needsReload(error) && (
        <Button type="button" variant="outline" disabled={busy} onClick={onReload}>
          {t.reload}
        </Button>
      )}
    </div>
  );

  const panel = (
    titleId: string,
    title: string,
    generatedAt: string,
    onDismiss: () => void,
    extra: ReactNode,
    children: ReactNode
  ) => (
    <div
      role="group"
      aria-labelledby={titleId}
      className="space-y-3 rounded-lg border border-dashed p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 id={titleId} tabIndex={-1} className="min-w-0 break-words font-medium">
          {title}
        </h3>
        <Button type="button" size="sm" variant="outline" onClick={() => discard(onDismiss)}>
          {t.draftDismiss}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        {t.draftNotSaved} {fill(t.draftGeneratedAt, { date: formatInstant(generatedAt, locale) })}
        {extra}
      </p>
      {children}
    </div>
  );

  const sourceNote = (source: DraftSourceNote) =>
    fill(t.draftSourceNote, { title: source.agendaItemTitle, text: source.excerpt });

  /** One drafted entry: what it says, where it comes from, and the two things to do with it. */
  const entry = (
    key: string,
    text: string,
    details: ReactNode,
    source: string,
    confirm: ReactNode,
    onDiscard: () => void
  ) => (
    <li key={key} className="space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-start gap-2">
        <Badge variant="outline">{t.unconfirmed}</Badge>
        <p className="min-w-0 flex-1 whitespace-pre-wrap break-words font-medium">{text}</p>
      </div>
      {details}
      <p className="break-words text-xs text-muted-foreground">{source}</p>
      <div className="flex flex-wrap gap-2">
        {confirm}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          aria-label={`${t.draftDiscard}: ${text}`}
          onClick={() => discard(onDiscard)}
        >
          {t.draftDiscard}
        </Button>
      </div>
    </li>
  );

  const addLabel = canEdit ? t.draftAddItem : t.draftSuggestItem;
  return (
    <section aria-labelledby="meeting-drafts" className="max-w-3xl space-y-3">
      <h2 id="meeting-drafts" className="text-lg font-semibold">
        {t.draftsTitle}
      </h2>
      <p className="text-sm text-muted-foreground">{t.draftsIntro}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {canDraftAgenda && agenda.status !== "drafted" && (
          <div className="space-y-1">
            <Button
              id="draft-agenda-button"
              type="button"
              variant="outline"
              disabled={busy || agenda.status === "loading"}
              aria-describedby="draft-agenda-hint"
              onClick={() => void draftAgenda()}
            >
              {t.draftAgenda}
            </Button>
            <p id="draft-agenda-hint" className="text-xs text-muted-foreground">
              {t.draftAgendaHint}
            </p>
          </div>
        )}
        {canDraftMinutes && minutes.status !== "drafted" && (
          <div className="space-y-1">
            <Button
              id="draft-minutes-button"
              type="button"
              variant="outline"
              disabled={busy || minutes.status === "loading"}
              aria-describedby="draft-minutes-hint"
              onClick={() => void draftMinutes()}
            >
              {t.draftMinutes}
            </Button>
            <p id="draft-minutes-hint" className="text-xs text-muted-foreground">
              {t.draftMinutesHint}
            </p>
          </div>
        )}
      </div>
      {failure}
      {agenda.status === "drafted"
        ? panel(
            "draft-agenda-title",
            t.draftAgendaPanel,
            agenda.generatedAt,
            () => setAgenda({ status: "idle" }),
            <>
              {" · "}
              <Link className="text-primary underline" to={`${basePath}/${agenda.sourceMeetingId}`}>
                {t.previousMeeting}
              </Link>
            </>,
            <ul className="space-y-3">
              {agenda.items.map((item) =>
                entry(
                  item.key,
                  item.value.title,
                  item.value.notes && (
                    <p className="whitespace-pre-wrap break-words text-sm">{item.value.notes}</p>
                  ),
                  fill(
                    item.value.source.kind === "action" ? t.draftSourceAction : t.draftSourceItem,
                    { text: item.value.source.text }
                  ),
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    aria-label={`${addLabel}: ${item.value.title}`}
                    onClick={() => void addItem(item)}
                  >
                    {addLabel}
                  </Button>,
                  () => dropItem(item.key)
                )
              )}
            </ul>
          )
        : note(agenda, t.draftAgendaNeeds)}
      {minutes.status === "drafted"
        ? panel(
            "draft-minutes-title",
            t.draftMinutesPanel,
            minutes.generatedAt,
            () => setMinutes({ status: "idle" }),
            null,
            <>
              {minutes.decisions.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-sm font-medium">{t.decisions}</h4>
                  <ul aria-label={t.decisions} className="space-y-3">
                    {minutes.decisions.map((decision) => {
                      const usable = acceptedItem(decision.value.agendaItemId);
                      return entry(
                        decision.key,
                        decision.value.text,
                        !usable && <p className="text-sm">{t.draftItemGone}</p>,
                        sourceNote(decision.value.source),
                        usable && canRecordDecisions && (
                          <Button
                            type="button"
                            size="sm"
                            disabled={busy}
                            aria-label={`${t.draftRecordDecision}: ${decision.value.text}`}
                            onClick={() => void recordDecision(decision)}
                          >
                            {t.draftRecordDecision}
                          </Button>
                        ),
                        () => dropMinutesEntry(decision.key)
                      );
                    })}
                  </ul>
                </div>
              )}
              {minutes.actions.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-sm font-medium">{t.followUps}</h4>
                  <p className="text-xs text-muted-foreground">
                    {canCreateTask ? t.draftTaskHint : t.followUpsNoAccess}
                  </p>
                  <ul aria-label={t.followUps} className="space-y-3">
                    {minutes.actions.map((task) => {
                      const usable = acceptedItem(task.value.agendaItemId);
                      const openerId = `draft-${task.key}`;
                      return entry(
                        task.key,
                        task.value.title,
                        !usable && <p className="text-sm">{t.draftItemGone}</p>,
                        sourceNote(task.value.source),
                        usable && canCreateTask && (
                          <Button
                            id={openerId}
                            type="button"
                            size="sm"
                            disabled={busy}
                            aria-label={`${t.createTask}: ${task.value.title}`}
                            onClick={() =>
                              onCreateTask({
                                origin: { agendaItemId: task.value.agendaItemId },
                                openerId,
                                title: task.value.title,
                                onSaved: () => dropMinutesEntry(task.key),
                              })
                            }
                          >
                            {t.createTask}
                          </Button>
                        ),
                        () => dropMinutesEntry(task.key)
                      );
                    })}
                  </ul>
                </div>
              )}
            </>
          )
        : note(minutes, t.draftMinutesNeeds)}
    </section>
  );
}
