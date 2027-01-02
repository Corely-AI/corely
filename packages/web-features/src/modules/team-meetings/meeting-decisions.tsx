import { useEffect, useRef, useState, type FormEvent } from "react";
import { Badge, Button, Label, Textarea } from "@corely/ui";
import {
  TEAM_MEETINGS_LIMITS,
  type AgendaItemView,
  type MeetingDecisionView,
  type TeamMeetingDetail,
} from "@corely/contracts";
import type { TeamMeetingsClient } from "./team-meetings-client";
import {
  excerpt,
  fill,
  formatInstant,
  needsReload,
  type TeamMeetingsCopy,
  type TeamMeetingsErrorKind,
} from "./team-meetings-copy";
import { FormFields, personName } from "./meeting-form";
import type { RunMeetingCommand } from "./meeting-agenda";

/** What a follow-up task comes from: an agenda item or a decision of the meeting. */
export type ActionOrigin = { agendaItemId: string } | { decisionId: string };

/** What the decisions of an item show about follow-up tasks, once those are loaded. */
export interface ItemTasks {
  count: (origin: ActionOrigin) => number;
  /** Left out when the reader may not create tasks. `openerId` gets the keyboard back. */
  create?: (origin: ActionOrigin, openerId: string) => void;
}

/** A decision with the corrections that were added to it after the meeting was closed. */
export interface DecisionThread {
  root: MeetingDecisionView;
  corrections: MeetingDecisionView[];
}

/**
 * The decisions of one agenda item in the order they were recorded. A correction is placed with
 * the decision it corrects, also when it corrects an earlier correction of that decision.
 */
export function decisionThreads(
  decisions: readonly MeetingDecisionView[],
  agendaItemId: string
): DecisionThread[] {
  const byId = new Map(decisions.map((decision) => [decision.id, decision]));
  const rootOf = (decision: MeetingDecisionView) => {
    let current = decision;
    for (let steps = 0; steps < decisions.length; steps += 1) {
      const corrected = current.correctsDecisionId && byId.get(current.correctsDecisionId);
      if (!corrected) {
        break;
      }
      current = corrected;
    }
    return current;
  };
  const threads = new Map<string, DecisionThread>();
  for (const decision of decisions) {
    const root = rootOf(decision);
    if (root.agendaItemId !== agendaItemId) {
      continue;
    }
    const thread = threads.get(root.id) ?? { root, corrections: [] };
    if (decision.id !== root.id) {
      thread.corrections.push(decision);
    }
    threads.set(root.id, thread);
  }
  return [...threads.values()];
}

/** Entries that a later entry of their thread replaced: only the last one holds. */
export function replacedDecisions(
  decisions: readonly MeetingDecisionView[],
  agendaItemIds: Iterable<string>
): Set<string> {
  return new Set(
    [...agendaItemIds].flatMap((agendaItemId) =>
      decisionThreads(decisions, agendaItemId).flatMap(({ root, corrections }) =>
        [root, ...corrections].slice(0, -1).map((entry) => entry.id)
      )
    )
  );
}

type Draft =
  | { mode: "record"; text: string }
  | { mode: "edit"; decisionId: string; baseline: string; text: string }
  | { mode: "correct"; decisionId: string; text: string };

/** After the meeting changed: keep the entered text while the form is still allowed. */
function rebaseDraft(draft: Draft, meeting: TeamMeetingDetail, item: AgendaItemView): Draft | null {
  if (draft.mode === "record") {
    return meeting.access.canRecordDecisions && item.state === "ACCEPTED" ? draft : null;
  }
  const decision = meeting.decisions.find((entry) => entry.id === draft.decisionId);
  if (!decision) {
    return null;
  }
  if (draft.mode === "correct") {
    // Someone else may have corrected it meanwhile; a correction always follows the latest entry.
    const thread = decisionThreads(meeting.decisions, item.id).find(({ root, corrections }) =>
      [root, ...corrections].some((entry) => entry.id === draft.decisionId)
    );
    const latest = thread?.corrections.at(-1) ?? decision;
    return meeting.access.canCorrectDecisions ? { ...draft, decisionId: latest.id } : null;
  }
  if (!decision.canEdit) {
    return null;
  }
  const untouched = draft.text === draft.baseline;
  return { ...draft, baseline: decision.text, text: untouched ? decision.text : draft.text };
}

/**
 * What the meeting decided about one agenda item. While the meeting is open, participants record
 * decisions and the recorder or organizer edits them. Once it is closed, a correction is added
 * as a new entry below the decision, which stays as it was written.
 */
export function ItemDecisions({
  t,
  locale,
  client,
  meeting,
  item,
  busy,
  error,
  run,
  onReload,
  onClearError,
  tasks,
}: {
  t: TeamMeetingsCopy;
  locale: string;
  client: TeamMeetingsClient;
  meeting: TeamMeetingDetail;
  item: AgendaItemView;
  busy: boolean;
  /** The failure of this item's last decision command. */
  error: TeamMeetingsErrorKind | "";
  run: RunMeetingCommand;
  onReload: () => void;
  onClearError: () => void;
  tasks?: ItemTasks;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [invalid, setInvalid] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const returnFocus = useRef<string | null>(null);
  const { canRecordDecisions, canCorrectDecisions } = meeting.access;
  const accepted = item.state === "ACCEPTED";

  // A newer meeting (own command or reload) moves an open form onto that version.
  useEffect(() => {
    setDraft((current) => current && rebaseDraft(current, meeting, item));
  }, [meeting, item]);

  // Opening a form moves the keyboard into it; closing it returns to the control that opened it.
  const draftKey = draft ? `${draft.mode}:${"decisionId" in draft ? draft.decisionId : ""}` : "";
  useEffect(() => {
    if (draftKey) {
      field.current?.focus();
    } else if (returnFocus.current) {
      document.getElementById(returnFocus.current)?.focus();
      returnFocus.current = null;
    }
  }, [draftKey]);

  function open(next: Draft | null, openerId?: string) {
    setInvalid(false);
    onClearError();
    if (openerId) {
      returnFocus.current = openerId;
    }
    setDraft(next);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const text = draft?.text.trim() ?? "";
    setInvalid(!text);
    if (!draft || !text) {
      return;
    }
    if (draft.mode === "edit" && text === draft.baseline) {
      open(null);
      return;
    }
    const version = meeting.version;
    const saved =
      draft.mode === "record"
        ? run(["decision.record", item.id, text], (key) =>
            client.recordDecision(meeting.id, { agendaItemId: item.id, text }, key)
          )
        : draft.mode === "edit"
          ? run(["decision.update", draft.decisionId, text, version], (key) =>
              client.updateDecision(
                meeting.id,
                draft.decisionId,
                { text, expectedVersion: version },
                key
              )
            )
          : run(["decision.correct", draft.decisionId, text], (key) =>
              client.correctDecision(meeting.id, draft.decisionId, text, key)
            );
    if (await saved) {
      setDraft(null);
    }
  }

  const threads = decisionThreads(meeting.decisions, item.id);
  const canRecord = canRecordDecisions && accepted;
  const createTask = accepted || threads.length > 0 ? tasks?.create : undefined;
  const itemTasks = tasks?.count({ agendaItemId: item.id }) ?? 0;
  if (!threads.length && !canRecord && !createTask && !itemTasks) {
    return null;
  }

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

  const correcting = draft?.mode === "correct";
  const formTitle = !draft
    ? ""
    : draft.mode === "record"
      ? t.recordDecision
      : draft.mode === "edit"
        ? t.editDecision
        : t.addCorrection;
  const fieldId = `decision-text-${item.id}`;
  const form = draft && (
    <form
      aria-label={`${formTitle}: ${item.title}`}
      className="grid gap-2"
      onSubmit={(event) => void save(event)}
      noValidate
    >
      <FormFields saving={busy}>
        <Label htmlFor={fieldId}>{correcting ? t.correction : t.decisionText}</Label>
        <Textarea
          id={fieldId}
          ref={field}
          maxLength={TEAM_MEETINGS_LIMITS.decisionTextMax}
          aria-describedby={`${fieldId}-hint`}
          value={draft.text}
          onChange={(event) => {
            setInvalid(false);
            if (error && !needsReload(error)) {
              onClearError();
            }
            setDraft({ ...draft, text: event.target.value });
          }}
        />
        <p id={`${fieldId}-hint`} className="text-xs text-muted-foreground">
          {correcting ? t.correctionHint : t.decisionHint}
        </p>
        {invalid ? (
          <p role="alert" className="text-sm text-destructive">
            {correcting ? t.invalidCorrection : t.invalidDecision}
          </p>
        ) : (
          failure
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>
            {draft.mode === "edit" ? t.saveDecision : formTitle}
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => open(null)}>
            {t.cancel}
          </Button>
        </div>
      </FormFields>
    </form>
  );

  const corrected = replacedDecisions(meeting.decisions, [item.id]);
  const entry = (decision: MeetingDecisionView) => {
    const isCorrection = decision.correctsDecisionId !== null;
    const isCorrected = corrected.has(decision.id);
    const name = decision.recordedBy
      ? personName(t, decision.recordedBy) +
        (decision.recordedBy.archived ? ` (${t.archived})` : "")
      : "";
    return (
      <div className="space-y-1">
        {isCorrected && <Badge variant="secondary">{t.corrected}</Badge>}
        {/* A corrected entry stays readable as it was written; it is marked, not struck out. */}
        <p
          className={`whitespace-pre-wrap break-words text-sm ${
            isCorrected ? "text-muted-foreground" : ""
          }`}
        >
          {decision.text}
        </p>
        <p className="text-xs text-muted-foreground">
          {isCorrection
            ? name
              ? fill(t.correctionBy, { name })
              : t.correctionByManager
            : name
              ? fill(t.recordedBy, { name })
              : t.recordedByManager}
          {" · "}
          <time dateTime={decision.recordedAt}>{formatInstant(decision.recordedAt, locale)}</time>
          {decision.updatedAt !== decision.recordedAt &&
            ` · ${fill(t.decisionChanged, { date: formatInstant(decision.updatedAt, locale) })}`}
        </p>
      </div>
    );
  };

  return (
    <div className="space-y-3 border-t pt-3">
      {threads.length > 0 && (
        <>
          <h4 className="text-sm font-medium">{t.decisions}</h4>
          <ul aria-label={`${t.decisions}: ${item.title}`} className="space-y-3">
            {threads.map(({ root, corrections }) => {
              // The entry that holds now: the decision, or the last correction added to it.
              const current = corrections[corrections.length - 1] ?? root;
              const label = (action: string) => `${action}: ${excerpt(current.text, 60)}`;
              const inThread = (id: string) =>
                id === root.id || corrections.some((correction) => correction.id === id);
              const active = draft && "decisionId" in draft && inThread(draft.decisionId);
              const taskCount = [root, ...corrections].reduce(
                (sum, decision) => sum + (tasks?.count({ decisionId: decision.id }) ?? 0),
                0
              );
              return (
                <li key={root.id} className="space-y-2 border-l-2 pl-3">
                  {active && draft.mode === "edit" ? form : entry(root)}
                  {corrections.length > 0 && (
                    <ul aria-label={t.correction} className="space-y-2 border-l-2 pl-3">
                      {corrections.map((correction) => (
                        <li key={correction.id}>{entry(correction)}</li>
                      ))}
                    </ul>
                  )}
                  {taskCount > 0 && (
                    <p className="text-xs text-muted-foreground">
                      {fill(t.followUpCount, { count: taskCount })}
                    </p>
                  )}
                  {active && draft.mode === "correct" && form}
                  {!draft && (root.canEdit || canCorrectDecisions || createTask) && (
                    <div className="flex flex-wrap gap-2">
                      {root.canEdit && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          id={`decision-edit-${root.id}`}
                          aria-label={label(t.editDecision)}
                          onClick={() =>
                            open(
                              {
                                mode: "edit",
                                decisionId: root.id,
                                baseline: root.text,
                                text: root.text,
                              },
                              `decision-edit-${root.id}`
                            )
                          }
                        >
                          {t.edit}
                        </Button>
                      )}
                      {canCorrectDecisions && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          id={`decision-correct-${root.id}`}
                          aria-label={label(t.addCorrection)}
                          onClick={() =>
                            open(
                              { mode: "correct", decisionId: current.id, text: "" },
                              `decision-correct-${root.id}`
                            )
                          }
                        >
                          {t.addCorrection}
                        </Button>
                      )}
                      {createTask && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          id={`decision-task-${root.id}`}
                          aria-label={label(t.createTask)}
                          onClick={() =>
                            createTask({ decisionId: current.id }, `decision-task-${root.id}`)
                          }
                        >
                          {t.createTask}
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      {itemTasks > 0 && (
        <p className="text-xs text-muted-foreground">
          {fill(t.followUpCount, { count: itemTasks })}
        </p>
      )}
      {draft?.mode === "record" && form}
      {!draft && (
        <>
          {failure}
          {(canRecord || (createTask && accepted)) && (
            <div className="flex flex-wrap gap-2">
              {canRecord && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  id={`decision-record-${item.id}`}
                  aria-label={`${t.recordDecision}: ${item.title}`}
                  onClick={() => open({ mode: "record", text: "" }, `decision-record-${item.id}`)}
                >
                  {t.recordDecision}
                </Button>
              )}
              {createTask && accepted && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  id={`item-task-${item.id}`}
                  aria-label={`${t.createTask}: ${item.title}`}
                  onClick={() => createTask({ agendaItemId: item.id }, `item-task-${item.id}`)}
                >
                  {t.createTask}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
