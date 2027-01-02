import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowDown, ArrowUp } from "lucide-react";
import { Badge, Button, LoadingSkeleton } from "@corely/ui";
import type { InitiativeTask, InitiativeTasks, InitiativeView, Milestone } from "@corely/contracts";
import type { InitiativesClient } from "./initiatives-client";
import {
  countsText,
  formatCivilDate,
  formatInstant,
  type InitiativesCopy,
} from "./initiatives-copy";
import { MilestoneForm, MilestoneLinkForm, MilestoneTaskForm } from "./milestone-forms";
import { useCommand } from "./use-command";

/** The one form or question that is open; `milestoneId` is empty for a new milestone. */
type Panel = { kind: "add" | "edit" | "task" | "link" | "remove"; milestoneId: string } | null;

/** Ordered milestones and their employee tasks, which are always read from Tasks. */
export function InitiativeMilestones({
  t,
  client,
  initiative,
  locale,
  onChange,
  onReload,
  onAccessLost,
}: {
  t: InitiativesCopy;
  client: InitiativesClient;
  initiative: InitiativeView;
  locale: string;
  onChange: (initiative: InitiativeView) => void;
  onReload: () => Promise<void>;
  onAccessLost: (kind: "denied" | "notFound") => void;
}) {
  const [tasks, setTasks] = useState<InitiativeTasks>();
  const [tasksFailed, setTasksFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [panel, setPanel] = useState<Panel>(null);
  const { busy, error, clearError, run } = useCommand(onAccessLost);
  const taskCommands = useRef(0);
  const { hash } = useLocation();
  const { id, version, milestones } = initiative;
  const { canManage } = initiative.access;
  const editable = canManage && !initiative.archivedAt && initiative.status !== "COMPLETED";

  useEffect(() => {
    const controller = new AbortController();
    // The answer to a later command is newer than this read and must not be replaced by it.
    const before = taskCommands.current;
    const current = () => !controller.signal.aborted && before === taskCommands.current;
    setTasksFailed(false);
    void client.tasks(id, controller.signal).then(
      (result) => current() && setTasks(result),
      () => current() && setTasksFailed(true)
    );
    return () => controller.abort();
  }, [client, id, version, revision]);

  // A task links back to `#milestone-<id>`, which exists only after the record has loaded.
  useEffect(() => {
    if (hash.startsWith("#milestone-")) {
      document.getElementById(hash.slice(1))?.scrollIntoView?.({ block: "start" });
    }
  }, [hash]);

  const open = (next: Panel) => {
    clearError();
    setPanel(next);
  };
  /**
   * Milestone commands change the initiative record at its loaded version. Only a command sent
   * from the open panel closes it; another one must not discard what was typed there.
   */
  const change = (
    path: string,
    fields: object = {},
    { method = "POST", fromPanel = false }: { method?: "POST" | "PATCH"; fromPanel?: boolean } = {}
  ) => {
    const body = { version, ...fields };
    void run(
      [method, path, body],
      (key) => client.command(method, `/${id}/milestones${path}`, body, key),
      (updated) => {
        if (fromPanel) {
          setPanel(null);
        }
        onChange(updated);
      }
    );
  };
  const changeTasks = (
    command: unknown,
    send: (key: string) => Promise<InitiativeTasks>,
    { fromPanel = false } = {}
  ) =>
    void run(command, send, (updated) => {
      if (fromPanel) {
        setPanel(null);
      }
      taskCommands.current += 1;
      setTasks(updated);
      setTasksFailed(false);
    });
  const move = (index: number, offset: 1 | -1) => {
    const milestoneIds = milestones.map((milestone) => milestone.id);
    milestoneIds.splice(index + offset, 0, ...milestoneIds.splice(index, 1));
    change("/order", { milestoneIds });
  };

  const errorMessage = error && (
    <div role="alert" className="space-y-2 text-sm text-destructive">
      <p>{t[error]}</p>
      {(error === "conflict" || error === "closed" || error === "milestoneMissing") && (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void onReload().then(clearError)}
        >
          {t.reload}
        </Button>
      )}
    </div>
  );

  const adding = canManage && panel?.kind === "add";
  function panelContent(milestone: Milestone) {
    switch (panel?.kind) {
      case "edit":
        return (
          <MilestoneForm
            t={t}
            milestone={milestone}
            busy={busy}
            onSubmit={(fields) =>
              change(`/${milestone.id}`, fields, { method: "PATCH", fromPanel: true })
            }
            onCancel={() => open(null)}
          />
        );
      case "task":
        return (
          <MilestoneTaskForm
            t={t}
            client={client}
            busy={busy}
            onSubmit={(task) =>
              changeTasks(
                ["task", milestone.id, task],
                (key) => client.createTask(id, milestone.id, task, key),
                { fromPanel: true }
              )
            }
            onCancel={() => open(null)}
          />
        );
      case "link":
        return (
          <MilestoneLinkForm
            t={t}
            client={client}
            linkedTaskIds={tasks?.items.map((task) => task.id) ?? []}
            busy={busy}
            onSelect={(taskId) =>
              changeTasks(
                ["link", milestone.id, taskId],
                (key) => client.linkTask(id, milestone.id, taskId, key),
                { fromPanel: true }
              )
            }
            onCancel={() => open(null)}
          />
        );
      case "remove":
        return (
          <div
            role="alertdialog"
            aria-label={t.removeMilestone}
            aria-describedby="milestone-remove"
            className="space-y-3 rounded-md border p-3"
          >
            <p id="milestone-remove" className="text-sm">
              {t.confirmRemoveMilestone}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                disabled={busy}
                onClick={() => change(`/${milestone.id}/remove`, {}, { fromPanel: true })}
              >
                {t.confirm}
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => open(null)}>
                {t.cancel}
              </Button>
            </div>
          </div>
        );
      default:
        return null;
    }
  }

  return (
    <section aria-labelledby="initiative-milestones" aria-busy={busy} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="initiative-milestones" className="text-lg font-semibold">
          {t.milestones}
        </h2>
        {editable && !adding && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => open({ kind: "add", milestoneId: "" })}
          >
            {t.addMilestone}
          </Button>
        )}
      </div>
      {milestones.length === 0 && !(editable && adding) && (
        <p className="text-sm text-muted-foreground">{t.noMilestones}</p>
      )}
      {milestones.length > 0 && tasks?.available === false && (
        <p className="text-sm text-muted-foreground">{t.tasksUnavailable}</p>
      )}
      {milestones.length > 0 && tasksFailed && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          <p>{t.tasksError}</p>
          <Button size="sm" variant="outline" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      )}
      {milestones.length > 0 && tasks && (
        <p className="text-sm text-muted-foreground">
          {t.milestonesReached
            .replace("{reached}", String(milestones.filter((entry) => entry.reachedAt).length))
            .replace("{total}", String(milestones.length))}
        </p>
      )}
      {tasks?.items.some((task) => task.dueAt) && (
        <p className="text-sm text-muted-foreground">
          {t.dueZone.replace("{zone}", tasks.timezone)}
        </p>
      )}
      <ol className="space-y-3">
        {milestones.map((milestone, index) => {
          const active = canManage && panel?.milestoneId === milestone.id;
          return (
            <li
              key={milestone.id}
              id={`milestone-${milestone.id}`}
              className="scroll-mt-20 space-y-3 rounded-lg border p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="break-words font-medium">{milestone.name}</h3>
                  <p className="text-sm text-muted-foreground">
                    {milestone.targetDate
                      ? `${t.targetDate}: ${formatCivilDate(milestone.targetDate, locale)}`
                      : t.noTargetDate}
                  </p>
                </div>
                <Badge variant={milestone.reachedAt ? "default" : "secondary"}>
                  {milestone.reachedAt ? t.reached : t.openState}
                </Badge>
              </div>
              {tasks ? (
                <MilestoneTasks
                  t={t}
                  tasks={tasks}
                  milestoneId={milestone.id}
                  locale={locale}
                  busy={busy}
                  onUnlink={(task) =>
                    changeTasks(["unlink", task.id], (key) => client.unlinkTask(id, task.id, key))
                  }
                />
              ) : (
                !tasksFailed && <LoadingSkeleton variant="list" label={t.loadingTasks} />
              )}
              {/* Hidden, not removed: what was typed is there again after a reopen or restore. */}
              {active && <div hidden={!editable}>{panelContent(milestone)}</div>}
              {active && errorMessage}
              {editable && !active && (
                <div className="flex flex-wrap gap-2">
                  {tasks?.access.canCreate && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => open({ kind: "task", milestoneId: milestone.id })}
                    >
                      {t.addTask}
                    </Button>
                  )}
                  {tasks?.access.canLink && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => open({ kind: "link", milestoneId: milestone.id })}
                    >
                      {t.linkTask}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      change(`/${milestone.id}/${milestone.reachedAt ? "reopen" : "reach"}`)
                    }
                  >
                    {milestone.reachedAt ? t.markOpen : t.markReached}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => open({ kind: "edit", milestoneId: milestone.id })}
                  >
                    {t.edit}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => open({ kind: "remove", milestoneId: milestone.id })}
                  >
                    {t.remove}
                  </Button>
                  {milestones.length > 1 && (
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy || index === 0}
                        aria-label={`${t.moveUp}: ${milestone.name}`}
                        onClick={() => move(index, -1)}
                      >
                        <ArrowUp aria-hidden className="size-4" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy || index === milestones.length - 1}
                        aria-label={`${t.moveDown}: ${milestone.name}`}
                        onClick={() => move(index, 1)}
                      >
                        <ArrowDown aria-hidden className="size-4" />
                      </Button>
                    </>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {adding && (
        <div hidden={!editable}>
          <MilestoneForm
            t={t}
            busy={busy}
            onSubmit={(fields) => change("", fields, { fromPanel: true })}
            onCancel={() => open(null)}
          />
        </div>
      )}
      {!milestones.some((milestone) => milestone.id === panel?.milestoneId) && errorMessage}
    </section>
  );
}

function MilestoneTasks({
  t,
  tasks,
  milestoneId,
  locale,
  busy,
  onUnlink,
}: {
  t: InitiativesCopy;
  tasks: InitiativeTasks;
  milestoneId: string;
  locale: string;
  busy: boolean;
  onUnlink: (task: InitiativeTask) => void;
}) {
  if (!tasks.available) {
    return null;
  }
  const items = tasks.items.filter((task) => task.milestoneId === milestoneId);
  const counts = tasks.progress.find((entry) => entry.milestoneId === milestoneId);
  const hidden = tasks.hidden.find((entry) => entry.milestoneId === milestoneId)?.count ?? 0;
  return (
    <>
      {items.length > 0 && counts && <p className="text-sm">{countsText(t, counts)}</p>}
      {items.length > 0 ? (
        <ul className="divide-y rounded-md border">
          {items.map((task) => (
            <li
              key={task.id}
              className="flex flex-wrap items-center justify-between gap-2 p-2 text-sm"
            >
              <div className="min-w-0">
                <Link
                  className="break-words font-medium underline-offset-4 hover:underline"
                  to={`/tasks?task=${encodeURIComponent(task.id)}`}
                >
                  {task.title}
                </Link>
                <p className="text-muted-foreground">
                  {task.ownerArchived ? `${task.ownerName} (${t.formerStaff})` : task.ownerName}
                  {task.dueAt &&
                    ` · ${t.due}: ${formatInstant(task.dueAt, locale, tasks.timezone)}`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {task.overdue && <Badge variant="destructive">{t.overdue}</Badge>}
                <Badge variant={task.status === "COMPLETED" ? "default" : "secondary"}>
                  {t.taskStatus[task.status]}
                </Badge>
                {tasks.access.canLink && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    aria-label={`${t.unlink}: ${task.title}`}
                    onClick={() => onUnlink(task)}
                  >
                    {t.unlink}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        hidden === 0 && <p className="text-sm text-muted-foreground">{t.noTasks}</p>
      )}
      {hidden > 0 && (
        <p className="text-sm text-muted-foreground">
          {(hidden === 1 ? t.hiddenTask : t.hiddenTasks).replace("{count}", String(hidden))}
        </p>
      )}
    </>
  );
}
