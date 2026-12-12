import { useState } from "react";
import { Button, Label } from "@corely/ui";
import {
  IssuePrioritySchema,
  type IssuePriority,
  type SupportTicketCommand,
  type SupportTicketDetail,
} from "@corely/contracts";
import type { HelpdeskClient } from "./helpdesk-client";
import {
  errorText,
  fill,
  memberName,
  supportStatusTransitions,
  type HelpdeskCopy,
  type HelpdeskErrorKind,
  type SupportMember,
} from "./helpdesk-copy";
import type { PerformTicketAction } from "./helpdesk-queries";
import { ResponseTargetBadge } from "./response-target-badge";
import { selectClass, StatusBadge } from "./ticket-list-shared";

type Area = "status" | "priority" | "assignee";

/** Agent-only queue controls. Rendered only when the API says the viewer is SUPPORT. */
export function TicketAgentPanel({
  t,
  locale,
  client,
  detail,
  perform,
  busy,
  members,
  currentUserId,
}: {
  t: HelpdeskCopy;
  locale: string;
  client: HelpdeskClient;
  detail: SupportTicketDetail;
  perform: PerformTicketAction;
  busy: boolean;
  members?: SupportMember[];
  currentUserId?: string;
}) {
  const { ticket } = detail;
  const queue = ticket.queue;
  const [failure, setFailure] = useState<{ area: Area; kind: HelpdeskErrorKind }>();
  const [picked, setPicked] = useState("");

  async function run(area: Area, command: SupportTicketCommand) {
    setFailure(undefined);
    const result = await perform(() => client.command(ticket.id, command));
    if (result !== "ok" && result !== "stale") {
      setFailure({ area, kind: result });
    }
    return result;
  }
  const failed = (area: Area) =>
    failure?.area === area ? (
      <p role="alert" className="text-sm text-destructive">
        {area === "assignee" && failure.kind === "invalid"
          ? t.assigneeNotAgent
          : errorText(t, failure.kind)}
      </p>
    ) : null;

  if (!queue) {
    return null;
  }
  const assignee = queue.assigneeUserId;
  const others = (members ?? []).filter((member) => member.userId !== assignee);
  return (
    <section
      aria-labelledby="support-queue-controls"
      className="space-y-5 rounded-lg border border-border bg-card p-4"
    >
      <h2 id="support-queue-controls" className="text-lg font-semibold">
        {t.queueControls}
      </h2>

      <div className="space-y-2">
        <h3 className="text-sm font-medium">{t.colStatus}</h3>
        <StatusBadge t={t} status={ticket.status} />
        <div className="flex flex-wrap gap-2" role="group" aria-label={t.changeStatus}>
          {supportStatusTransitions[ticket.status].map((status) => (
            <Button
              key={status}
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                void run("status", { action: "status", version: ticket.version, status })
              }
            >
              {fill(t.setStatus, { status: t.status[status] })}
            </Button>
          ))}
        </div>
        {failed("status")}
      </div>

      <div className="grid gap-1">
        <Label htmlFor="support-priority">{t.colPriority}</Label>
        <select
          id="support-priority"
          className={selectClass}
          value={queue.priority}
          disabled={busy}
          onChange={(event) =>
            void run("priority", {
              action: "priority",
              version: ticket.version,
              priority: event.target.value as IssuePriority,
            })
          }
        >
          {IssuePrioritySchema.options.map((value) => (
            <option key={value} value={value}>
              {t.priority[value]}
            </option>
          ))}
        </select>
        {failed("priority")}
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-medium">{t.colAssignee}</h3>
        <p className="text-sm" data-testid="support-assignee">
          {memberName(t, members, assignee, currentUserId)}
        </p>
        <div className="flex flex-wrap gap-2">
          {currentUserId && assignee !== currentUserId && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                void run("assignee", {
                  action: "assign",
                  version: ticket.version,
                  assigneeUserId: currentUserId,
                })
              }
            >
              {t.assignToMe}
            </Button>
          )}
          {assignee && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                void run("assignee", {
                  action: "assign",
                  version: ticket.version,
                  assigneeUserId: null,
                })
              }
            >
              {t.unassign}
            </Button>
          )}
        </div>
        {others.length > 0 && (
          <div className="flex flex-wrap items-end gap-2">
            <div className="grid min-w-40 flex-1 gap-1">
              <Label htmlFor="support-assignee-pick">{t.assignTo}</Label>
              <select
                id="support-assignee-pick"
                className={selectClass}
                value={picked}
                onChange={(event) => setPicked(event.target.value)}
              >
                <option value="">{t.chooseMember}</option>
                {others.map((member) => (
                  <option key={member.userId} value={member.userId}>
                    {member.name}
                  </option>
                ))}
              </select>
            </div>
            <Button
              size="sm"
              disabled={busy || !picked}
              onClick={() =>
                void run("assignee", {
                  action: "assign",
                  version: ticket.version,
                  assigneeUserId: picked,
                }).then((result) => result === "ok" && setPicked(""))
              }
            >
              {t.assign}
            </Button>
          </div>
        )}
        {failed("assignee")}
      </div>

      <div className="space-y-2">
        <h3 className="text-sm font-medium">{t.colTarget}</h3>
        <ResponseTargetBadge t={t} locale={locale} target={queue.responseTarget} />
        <p className="text-xs text-muted-foreground">{t.targetNote}</p>
      </div>
    </section>
  );
}
