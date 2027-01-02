import type { MeetingActionList, MeetingDecisionView, TeamMeetingDetail } from "@corely/contracts";
import { decisionThreads } from "./meeting-decisions";
import type { VisibleTask } from "./meeting-follow-ups";
import { personName } from "./meeting-form";
import { fill, type TeamMeetingsCopy } from "./team-meetings-copy";

/**
 * A date and time with its time zone. Minutes are read by people in other places, so the zone
 * of the sender is written out instead of being implied.
 */
export function formatMinutesInstant(value: string, locale: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
    timeZone,
  }).format(new Date(value));
}

/** Later lines of a text stay under its first line. */
const indent = (text: string) => text.trim().replace(/\s*\n\s*/g, "\n  ");

/**
 * The minutes of a meeting as plain text in the language of the sender, put together from the
 * record on screen: the agenda in order, and for each item its decisions and follow-up tasks.
 *
 * - A corrected decision is given in its latest wording and marked as corrected. The wording it
 *   replaces follows, marked as no longer valid, so it cannot be read as the decision.
 * - Tasks appear with the assignee, due date and status Tasks reports now. A task the sender
 *   cannot see in Tasks is left out, and so is every task when `actions` is not loaded. The text
 *   then does not claim that an item has no follow-up task.
 * - Suggested items that were never accepted are not part of the minutes.
 *
 * The result is a starting point: the sender reads and edits it, and only what they send counts.
 */
export function composeMinutesText({
  t,
  locale,
  meeting,
  actions,
  timeZone,
}: {
  t: TeamMeetingsCopy;
  locale: string;
  meeting: TeamMeetingDetail;
  /** Follow-up tasks as Tasks reports them; `undefined` when they could not be loaded. */
  actions: MeetingActionList | undefined;
  /** The sender's own zone unless given. */
  timeZone?: string;
}): string {
  const when = (value: string) => formatMinutesInstant(value, locale, timeZone);
  const decisionsById = new Map(meeting.decisions.map((decision) => [decision.id, decision]));
  // A task belongs to the item it names, or to the item of the decision it names.
  const itemOf = (action: MeetingActionList["items"][number]) =>
    (action.decisionId && decisionsById.get(action.decisionId)?.agendaItemId) ||
    action.agendaItemId;
  const visible = (actions?.items ?? []).flatMap((action) =>
    action.task.availability === "available" ? [{ action, task: action.task }] : []
  );
  const listed = new Set<string>();

  const taskLine = (task: VisibleTask) =>
    `- ${fill(t.minutesTextTask, {
      title: task.title,
      owner: fill(t.assignedTo, { name: personName(t, task.owner) }),
      due: task.dueAt ? fill(t.dueOn, { date: when(task.dueAt) }) : t.noDueDate,
      status: task.status === "COMPLETED" ? t.taskStatusDone : t.taskStatusOpen,
    })}`;

  const decisionLines = (root: MeetingDecisionView, corrections: MeetingDecisionView[]) => {
    const current = corrections[corrections.length - 1];
    if (!current) {
      return [`- ${fill(t.fromDecision, { text: indent(root.text) })}`];
    }
    return [
      `- ${fill(t.minutesTextCorrected, {
        date: when(current.recordedAt),
        text: indent(current.text),
      })}`,
      ...[root, ...corrections.slice(0, -1)].map(
        (replaced) => `  ${fill(t.minutesTextReplaced, { text: indent(replaced.text) })}`
      ),
    ];
  };

  const lines = [
    fill(t.minutesTextHeading, { title: meeting.title }),
    fill(t.minutesTextDate, { date: when(meeting.startsAt) }),
    fill(t.minutesTextOrganizer, { name: personName(t, meeting.organizer) }),
    fill(t.minutesTextParticipants, {
      names: meeting.participants.map((person) => personName(t, person)).join(", "),
    }),
  ];

  const items = meeting.agenda.filter((item) => item.state === "ACCEPTED");
  items.forEach((item, index) => {
    const threads = decisionThreads(meeting.decisions, item.id);
    const tasks = visible.filter(({ action }) => itemOf(action) === item.id);
    const tasksKnown = actions?.items.every(
      (action) => action.task.availability === "available" || itemOf(action) !== item.id
    );
    tasks.forEach(({ action }) => listed.add(action.id));
    const records = [
      ...threads.flatMap(({ root, corrections }) => decisionLines(root, corrections)),
      ...tasks.map(({ task }) => taskLine(task)),
    ];
    lines.push(
      "",
      `${index + 1}. ${item.title}`,
      ...(records.length
        ? records
        : [`- ${tasksKnown ? t.minutesTextNoRecords : t.minutesTextNoDecision}`])
    );
  });

  // Tasks whose agenda item or decision is not part of the loaded record.
  const others = visible.filter(({ action }) => !listed.has(action.id));
  if (others.length) {
    lines.push("", `${t.minutesTextOtherTasks}:`, ...others.map(({ task }) => taskLine(task)));
  }
  return lines.join("\n");
}
