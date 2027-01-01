import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Button, Input, Label, LoadingSkeleton } from "@corely/ui";
import type { CreateMilestoneTask, EmployeeTask, Milestone, TaskAssignee } from "@corely/contracts";
import type { InitiativesClient } from "./initiatives-client";
import type { InitiativesCopy } from "./initiatives-copy";

const formClass = "grid gap-3 rounded-md border bg-muted/20 p-3 sm:grid-cols-2";

function FormActions({
  t,
  label,
  busy,
  onCancel,
}: {
  t: InitiativesCopy;
  label: string;
  busy: boolean;
  onCancel: () => void;
}) {
  return (
    <div className="flex flex-wrap gap-2 sm:col-span-2">
      <Button type="submit" size="sm" disabled={busy}>
        {label}
      </Button>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancel}>
        {t.cancel}
      </Button>
    </div>
  );
}

/** What is typed during a save would be lost when it succeeds. */
function LockedFields({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <fieldset disabled={busy} className="contents">
      {children}
    </fieldset>
  );
}

export function MilestoneForm({
  t,
  milestone,
  busy,
  onSubmit,
  onCancel,
}: {
  t: InitiativesCopy;
  /** Omitted for a new milestone. */
  milestone?: Milestone;
  busy: boolean;
  onSubmit: (fields: Pick<Milestone, "name" | "targetDate">) => void;
  onCancel: () => void;
}) {
  // Only what the user typed is kept here, so a reload after a conflict brings in the other field.
  const [edits, setEdits] = useState<{ name?: string; targetDate?: string }>({});
  const name = edits.name ?? milestone?.name ?? "";
  const targetDate = edits.targetDate ?? milestone?.targetDate ?? "";
  const label = milestone ? t.save : t.addMilestone;
  return (
    <form
      aria-label={milestone ? t.editMilestone : t.addMilestone}
      className={formClass}
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSubmit({ name: name.trim(), targetDate: targetDate || null });
      }}
    >
      <LockedFields busy={busy}>
        <div className="grid gap-1">
          <Label htmlFor="milestone-name">{t.milestoneName}</Label>
          <Input
            id="milestone-name"
            required
            pattern=".*\S.*"
            maxLength={120}
            value={name}
            onChange={(event) => setEdits({ ...edits, name: event.target.value })}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="milestone-target">{t.targetDateOptional}</Label>
          <Input
            id="milestone-target"
            type="date"
            value={targetDate}
            onChange={(event) => setEdits({ ...edits, targetDate: event.target.value })}
          />
        </div>
      </LockedFields>
      <FormActions t={t} label={label} busy={busy} onCancel={onCancel} />
    </form>
  );
}

function useLoaded<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; failed?: boolean }>({});
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState({});
    void load(controller.signal).then(
      (data) => !controller.signal.aborted && setState({ data }),
      () => !controller.signal.aborted && setState({ failed: true })
    );
    return () => controller.abort();
    // `load` is rebuilt on every render; its inputs are listed by the caller.
  }, [...deps, revision]);
  return { ...state, retry: () => setRevision((value) => value + 1) };
}

function LoadState({
  t,
  failed,
  retry,
  onCancel,
}: {
  t: InitiativesCopy;
  failed?: boolean;
  retry: () => void;
  onCancel?: () => void;
}) {
  if (!failed) {
    return <LoadingSkeleton variant="list" label={t.loadingTasks} />;
  }
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
      <p>{t.tasksError}</p>
      <Button type="button" size="sm" variant="outline" onClick={retry}>
        {t.retry}
      </Button>
      {onCancel && (
        <Button type="button" size="sm" variant="outline" onClick={onCancel}>
          {t.cancel}
        </Button>
      )}
    </div>
  );
}

/** Creates an employee task in Tasks. */
export function MilestoneTaskForm({
  t,
  client,
  busy,
  onSubmit,
  onCancel,
}: {
  t: InitiativesCopy;
  client: InitiativesClient;
  busy: boolean;
  onSubmit: (task: CreateMilestoneTask) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState("");
  const [ownerStaffId, setOwner] = useState("");
  const [due, setDue] = useState("");
  const assignees = useLoaded<TaskAssignee[]>((signal) => client.taskAssignees(signal), [client]);
  if (!assignees.data) {
    return (
      <LoadState t={t} failed={assignees.failed} retry={assignees.retry} onCancel={onCancel} />
    );
  }
  return (
    <form
      aria-label={t.addTask}
      className={formClass}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit({
          title: title.trim(),
          ownerStaffId,
          dueAt: due ? new Date(due).toISOString() : null,
        });
      }}
    >
      <LockedFields busy={busy}>
        <div className="grid gap-1 sm:col-span-2">
          <Label htmlFor="milestone-task-title">{t.taskTitle}</Label>
          <Input
            id="milestone-task-title"
            required
            pattern=".*\S.*"
            maxLength={240}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="milestone-task-assignee">{t.assignee}</Label>
          <select
            id="milestone-task-assignee"
            className="h-10 w-full rounded-md border bg-background px-3"
            required
            value={ownerStaffId}
            onChange={(event) => setOwner(event.target.value)}
          >
            <option value="">{t.chooseAssignee}</option>
            {assignees.data.map(({ id, displayName }) => (
              <option key={id} value={id}>
                {displayName}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1">
          <Label htmlFor="milestone-task-due">{t.dueOptional}</Label>
          <Input
            id="milestone-task-due"
            type="datetime-local"
            value={due}
            onChange={(event) => setDue(event.target.value)}
          />
        </div>
        <p className="text-xs text-muted-foreground sm:col-span-2">{t.taskHint}</p>
      </LockedFields>
      <FormActions t={t} label={t.createTask} busy={busy} onCancel={onCancel} />
    </form>
  );
}

/** Finds tasks the signed-in person may see and links one. */
export function MilestoneLinkForm({
  t,
  client,
  linkedTaskIds,
  busy,
  onSelect,
  onCancel,
}: {
  t: InitiativesCopy;
  client: InitiativesClient;
  linkedTaskIds: string[];
  busy: boolean;
  onSelect: (taskId: string) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const found = useLoaded<EmployeeTask[]>(
    async (signal) => (await client.searchTasks(query, signal)).items,
    [client, query]
  );
  const options = found.data?.filter(({ id }) => !linkedTaskIds.includes(id));
  return (
    <section aria-label={t.linkTask} className="space-y-3 rounded-md border bg-muted/20 p-3">
      <form
        role="search"
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setQuery(text);
        }}
      >
        <div className="grid min-w-0 flex-1 gap-1">
          <Label htmlFor="milestone-link-search">{t.searchTasks}</Label>
          <Input
            id="milestone-link-search"
            type="search"
            maxLength={120}
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        <Button type="submit" size="sm" variant="outline">
          {t.search}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancel}>
          {t.cancel}
        </Button>
      </form>
      {!options ? (
        <LoadState t={t} failed={found.failed} retry={found.retry} />
      ) : options.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.noTasksFound}</p>
      ) : (
        <ul className="divide-y rounded-md border bg-background">
          {options.map((task) => (
            <li key={task.id} className="flex items-center justify-between gap-3 p-2 text-sm">
              <span className="min-w-0 break-words">
                {task.title}
                <span className="text-muted-foreground">
                  {" · "}
                  {task.ownerName}
                  {" · "}
                  {t.taskStatus[task.status]}
                </span>
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                aria-label={`${t.link}: ${task.title}`}
                onClick={() => onSelect(task.id)}
              >
                {t.link}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
