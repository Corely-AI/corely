import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Badge, Button, Input, Label } from "@corely/ui";
import {
  CreateMeetingActionSchema,
  LinkMeetingActionSchema,
  type MeetingActionList,
  type MeetingActionTask,
  type MeetingActionView,
  type TeamMeetingDetail,
  type TeamMeetingStaffOptions,
} from "@corely/contracts";
import type { TeamMeetingsClient } from "./team-meetings-client";
import {
  excerpt,
  fill,
  formatInstant,
  fromLocalInput,
  needsReload,
  type TeamMeetingsCopy,
  type TeamMeetingsErrorKind,
} from "./team-meetings-copy";
import { FormFields, personName } from "./meeting-form";
import { replacedDecisions, type ActionOrigin } from "./meeting-decisions";

/** Tasks opens one task on its daily-work page. */
const taskRoute = "/tasks";
const selectClass = "h-10 w-full rounded-md border bg-background px-3";

/** A request from an agenda item or a decision to create a task about it. */
export interface TaskRequest {
  origin: ActionOrigin;
  /** The control that asked; it gets the keyboard back when the form closes. */
  openerId: string;
  /** A title to start from, which the person can change before anything is saved. */
  title?: string;
  /** Called once the task was created from this request. */
  onSaved?: () => void;
}

/** Runs one follow-up command; a retry of the same signature reuses its idempotency key. */
export type RunActionCommand = (
  signature: unknown,
  send: (key: string) => Promise<MeetingActionList>,
  notice: string
) => Promise<boolean>;

interface TaskDraft {
  mode: "create" | "link";
  /** `item:<id>` or `decision:<id>`; empty until chosen. */
  origin: string;
  title: string;
  ownerStaffId: string;
  /** `datetime-local` value in the browser's timezone. */
  dueAt: string;
  /** A task id, or the address of the task in Tasks. */
  taskRef: string;
}

const originValue = (origin: ActionOrigin) =>
  "decisionId" in origin ? `decision:${origin.decisionId}` : `item:${origin.agendaItemId}`;

/** Exactly one of the two is set, as the API requires. */
function originOf(value: string) {
  const [kind, id] = value.split(":");
  if (!id) {
    return null;
  }
  return kind === "decision"
    ? { agendaItemId: null, decisionId: id }
    : { agendaItemId: id, decisionId: null };
}

/** Accepts a task id, or the address of the task in Tasks in this app. */
export function parseTaskLink(raw: string): string | null {
  let id = raw.trim();
  if (/[/?]/.test(id)) {
    try {
      const url = new URL(id, window.location.origin);
      if (url.origin !== window.location.origin || url.pathname.replace(/\/$/, "") !== taskRoute) {
        return null;
      }
      id = url.searchParams.get("task") ?? "";
    } catch {
      return null;
    }
  }
  return /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

/** A task the reader can see in Tasks. */
export type VisibleTask = Extract<MeetingActionTask, { availability?: "available" }>;

/** One task as Tasks reports it now, with a link to it in Tasks. */
export function FollowUpTask({
  t,
  locale,
  task,
}: {
  t: TeamMeetingsCopy;
  locale: string;
  task: VisibleTask;
}) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Link
          className="min-w-0 break-words font-medium text-primary underline"
          to={`${taskRoute}?task=${encodeURIComponent(task.taskId)}`}
        >
          {task.title}
        </Link>
        <Badge variant={task.status === "COMPLETED" ? "outline" : "secondary"}>
          {task.status === "COMPLETED" ? t.taskStatusDone : t.taskStatusOpen}
        </Badge>
      </div>
      <p className="break-words text-sm text-muted-foreground">
        {fill(t.assignedTo, { name: personName(t, task.owner) })}
        {task.owner.archived ? ` (${t.archived})` : ""}
        {" · "}
        {task.dueAt ? fill(t.dueOn, { date: formatInstant(task.dueAt, locale) }) : t.noDueDate}
      </p>
    </>
  );
}

/**
 * The tasks that follow from the meeting. Tasks owns them: title, assignee, due date and status
 * are read from Tasks on every load, and a reader without access to Tasks learns only that a
 * task exists.
 */
export function MeetingFollowUps({
  t,
  locale,
  client,
  meeting,
  actions,
  failed,
  busy,
  error,
  staff,
  request,
  run,
  onNeedStaff,
  onRetry,
  onReload,
  onClearError,
}: {
  t: TeamMeetingsCopy;
  locale: string;
  client: TeamMeetingsClient;
  meeting: TeamMeetingDetail;
  /** `undefined` while loading, and after a failed load. */
  actions: MeetingActionList | undefined;
  failed: boolean;
  busy: boolean;
  /** The failure of the last follow-up command. */
  error: TeamMeetingsErrorKind | "";
  /** Active staff who can be assigned; `undefined` until loaded. */
  staff: TeamMeetingStaffOptions["items"] | undefined;
  request: TaskRequest | null;
  run: RunActionCommand;
  onNeedStaff: () => void;
  onRetry: () => void;
  onReload: () => void;
  onClearError: () => void;
}) {
  const [draft, setDraft] = useState<TaskDraft | null>(null);
  const [invalid, setInvalid] = useState(false);
  const firstField = useRef<HTMLInputElement>(null);
  const returnFocus = useRef<string | null>(null);
  const afterCreate = useRef<(() => void) | undefined>(undefined);
  const canCreate = Boolean(actions?.access.canCreate);
  const canLink = Boolean(actions?.access.canLink);
  const items = meeting.agenda.filter((item) => item.state === "ACCEPTED");
  const decisions = meeting.decisions;
  const corrected = replacedDecisions(
    decisions,
    new Set(decisions.map((decision) => decision.agendaItemId))
  );
  const origins = new Set([
    ...items.map((item) => `item:${item.id}`),
    ...decisions.map((decision) => `decision:${decision.id}`),
  ]);
  const originKey = [...origins].join();

  function open(mode: TaskDraft["mode"], origin: string, openerId: string, title = "") {
    setInvalid(false);
    onClearError();
    returnFocus.current = openerId;
    afterCreate.current = undefined;
    setDraft({ mode, origin, title, ownerStaffId: "", dueAt: "", taskRef: "" });
    if (mode === "create") {
      onNeedStaff();
    }
  }

  function close() {
    setInvalid(false);
    onClearError();
    afterCreate.current = undefined;
    setDraft(null);
  }

  // What the reader may do, and what the task can belong to, follow the latest data.
  useEffect(() => {
    setDraft((current) => {
      if (!current) {
        return current;
      }
      if (actions && !(current.mode === "create" ? canCreate : canLink)) {
        return null;
      }
      return current.origin && !originKey.split(",").includes(current.origin)
        ? { ...current, origin: "" }
        : current;
    });
  }, [actions, canCreate, canLink, originKey]);

  // Opening a form moves the keyboard into it; closing it returns to the control that opened it.
  // Declared before the request effect below, which names the control to return to.
  const draftMode = draft?.mode ?? "";
  useEffect(() => {
    if (draftMode) {
      firstField.current?.focus();
    } else if (returnFocus.current) {
      document.getElementById(returnFocus.current)?.focus();
      returnFocus.current = null;
    }
  }, [draftMode, request]);

  // An agenda item or a decision asked for a task about it.
  useEffect(() => {
    if (request && canCreate) {
      open("create", originValue(request.origin), request.openerId, request.title);
      afterCreate.current = request.onSaved;
    }
    // Only a new request opens the form; later renders leave it alone.
  }, [request]);

  function edit(patch: Partial<TaskDraft>) {
    setInvalid(false);
    if (error && !needsReload(error)) {
      onClearError();
    }
    setDraft((current) => current && { ...current, ...patch });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft) {
      return;
    }
    const origin = originOf(draft.origin);
    if (draft.mode === "link") {
      const body = LinkMeetingActionSchema.safeParse({
        taskId: parseTaskLink(draft.taskRef),
        ...origin,
      });
      setInvalid(!origin || !body.success);
      if (
        origin &&
        body.success &&
        (await run(
          ["action.link", body.data],
          (key) => client.linkAction(meeting.id, body.data, key),
          t.taskLinked
        ))
      ) {
        setDraft(null);
      }
      return;
    }
    const dueAt = draft.dueAt ? fromLocalInput(draft.dueAt) : null;
    const body = CreateMeetingActionSchema.safeParse({
      title: draft.title,
      ownerStaffId: draft.ownerStaffId,
      dueAt,
      ...origin,
    });
    const usable = Boolean(origin) && body.success && !(draft.dueAt && !dueAt);
    setInvalid(!usable);
    if (
      usable &&
      body.success &&
      (await run(
        ["action.create", body.data],
        (key) => client.createAction(meeting.id, body.data, key),
        t.taskCreated
      ))
    ) {
      afterCreate.current?.();
      afterCreate.current = undefined;
      setDraft(null);
    }
  }

  function originLabel(action: MeetingActionView): string {
    if (action.decisionId) {
      const decision = decisions.find((entry) => entry.id === action.decisionId);
      return decision ? fill(t.fromDecision, { text: excerpt(decision.text) }) : t.originUnknown;
    }
    const item = meeting.agenda.find((entry) => entry.id === action.agendaItemId);
    return item ? fill(t.fromItem, { title: item.title }) : t.originUnknown;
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

  const creating = draft?.mode === "create";
  const form = draft && (
    <form
      aria-label={creating ? t.createTask : t.linkTask}
      className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2"
      onSubmit={(event) => void save(event)}
      noValidate
    >
      <FormFields saving={busy}>
        {creating ? (
          <div className="grid gap-1 sm:col-span-2">
            <Label htmlFor="follow-up-title">{t.taskTitle}</Label>
            <Input
              id="follow-up-title"
              ref={firstField}
              maxLength={240}
              value={draft.title}
              onChange={(event) => edit({ title: event.target.value })}
            />
          </div>
        ) : (
          <div className="grid gap-1 sm:col-span-2">
            <Label htmlFor="follow-up-task-ref">{t.taskRef}</Label>
            <Input
              id="follow-up-task-ref"
              ref={firstField}
              maxLength={500}
              aria-describedby="follow-up-task-ref-hint"
              value={draft.taskRef}
              onChange={(event) => edit({ taskRef: event.target.value })}
            />
            <p id="follow-up-task-ref-hint" className="text-xs text-muted-foreground">
              {t.taskRefHint}
            </p>
          </div>
        )}
        <div className="grid content-start gap-1 sm:col-span-2">
          <Label htmlFor="follow-up-origin">{t.taskOrigin}</Label>
          <select
            id="follow-up-origin"
            className={selectClass}
            value={draft.origin}
            onChange={(event) => edit({ origin: event.target.value })}
          >
            <option value="">{t.chooseOrigin}</option>
            {items.length > 0 && (
              <optgroup label={t.originItems}>
                {items.map((item) => (
                  <option key={item.id} value={`item:${item.id}`}>
                    {item.title}
                  </option>
                ))}
              </optgroup>
            )}
            {decisions.length > 0 && (
              <optgroup label={t.decisions}>
                {decisions.map((decision) => (
                  <option key={decision.id} value={`decision:${decision.id}`}>
                    {excerpt(decision.text, 60)}
                    {corrected.has(decision.id) ? ` (${t.corrected})` : ""}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
        </div>
        {creating && (
          <>
            <div className="grid content-start gap-1">
              <Label htmlFor="follow-up-owner">{t.taskOwner}</Label>
              <select
                id="follow-up-owner"
                className={selectClass}
                disabled={!staff}
                value={draft.ownerStaffId}
                onChange={(event) => edit({ ownerStaffId: event.target.value })}
              >
                <option value="">{staff ? t.chooseOwner : t.loadingStaff}</option>
                {staff?.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.displayName || t.unknownPerson}
                  </option>
                ))}
              </select>
              {staff?.length === 0 && (
                <p className="text-xs text-muted-foreground">{t.noAssignees}</p>
              )}
            </div>
            <div className="grid content-start gap-1">
              <Label htmlFor="follow-up-due">{t.taskDue}</Label>
              <Input
                id="follow-up-due"
                type="datetime-local"
                aria-describedby="follow-up-due-hint"
                value={draft.dueAt}
                onChange={(event) => edit({ dueAt: event.target.value })}
              />
              <p id="follow-up-due-hint" className="text-xs text-muted-foreground">
                {t.startsAtHint}
              </p>
            </div>
          </>
        )}
        {invalid ? (
          <p role="alert" className="text-sm text-destructive sm:col-span-2">
            {creating ? t.invalidTask : t.invalidTaskLink}
          </p>
        ) : (
          failure && <div className="sm:col-span-2">{failure}</div>
        )}
        <div className="flex flex-wrap gap-2 sm:col-span-2">
          <Button type="submit" disabled={busy}>
            {creating ? t.createTask : t.linkTaskSubmit}
          </Button>
          <Button type="button" variant="outline" disabled={busy} onClick={close}>
            {t.cancel}
          </Button>
        </div>
      </FormFields>
    </form>
  );

  const hasOrigins = origins.size > 0;
  return (
    <section aria-labelledby="meeting-follow-ups" className="max-w-3xl space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="meeting-follow-ups" className="text-lg font-semibold">
          {t.followUps}
        </h2>
        {!draft && hasOrigins && (canCreate || canLink) && (
          <div className="flex flex-wrap gap-2">
            {canCreate && (
              <Button
                id="follow-up-create"
                disabled={busy}
                onClick={() => open("create", "", "follow-up-create")}
              >
                {t.createTask}
              </Button>
            )}
            {canLink && (
              <Button
                id="follow-up-link"
                variant="outline"
                disabled={busy}
                onClick={() => open("link", "", "follow-up-link")}
              >
                {t.linkTask}
              </Button>
            )}
          </div>
        )}
      </div>
      <p className="text-sm text-muted-foreground">{t.followUpsIntro}</p>
      {draft ? form : failure}
      {failed ? (
        <div role="alert" className="space-y-2 text-sm">
          <p>{t.followUpsFailed}</p>
          <Button type="button" variant="outline" disabled={busy} onClick={onRetry}>
            {t.retry}
          </Button>
        </div>
      ) : !actions ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t.followUpsLoading}
        </p>
      ) : (
        <>
          {actions.items.length === 0 ? (
            <p className="rounded-lg border p-4 text-sm text-muted-foreground">
              {t.followUpsEmpty}
            </p>
          ) : (
            <ul className="space-y-3">
              {actions.items.map((action) => {
                const task = action.task;
                return (
                  <li key={action.id} className="space-y-1 rounded-lg border p-4">
                    {task.availability === "available" ? (
                      <FollowUpTask t={t} locale={locale} task={task} />
                    ) : (
                      <p className="text-sm">{t.taskHidden}</p>
                    )}
                    <p className="break-words text-xs text-muted-foreground">
                      {originLabel(action)}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
          {!canCreate && (
            <p className="text-sm text-muted-foreground">
              {canLink ? t.followUpsLinkOnly : t.followUpsNoAccess}
            </p>
          )}
          {(canCreate || canLink) && !hasOrigins && (
            <p className="text-sm text-muted-foreground">{t.followUpsNeedOrigin}</p>
          )}
        </>
      )}
    </section>
  );
}
