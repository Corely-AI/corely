import { resolveCorelyLocale } from "@corely/contracts";
import messages from "./locales/team-meetings-copy.json";

export type TeamMeetingsCopy = typeof messages.en;
/** English, German and Vietnamese are translated; other locales fall back to English. */
const catalogs: Partial<Record<string, TeamMeetingsCopy>> = messages;

export function teamMeetingsCopy(locale: string | undefined): TeamMeetingsCopy {
  return catalogs[resolveCorelyLocale(locale)] ?? messages.en;
}

export type TeamMeetingsErrorKind =
  | "invalid"
  | "denied"
  | "notFound"
  | "conflict"
  | "notAllowed"
  | "linkUnavailable"
  | "staffUnavailable"
  | "ownerNotParticipant"
  | "staffProfileRequired"
  | "organizerRequired"
  | "keyReused"
  | "meetingLimit"
  | "participantLimit"
  | "agendaLimit"
  | "closed"
  | "notClosed"
  | "itemHasRecords"
  | "decisionGone"
  | "decisionLimit"
  | "actionLimit"
  | "actionAlreadyLinked"
  | "actionOriginGone"
  | "tasksUnavailable"
  | "taskUnavailable"
  | "taskLinkRefused"
  | "noMinutesRecipients"
  | "minutesLimit"
  | "failed";

export function statusOf(error: unknown): number {
  return typeof error === "object" && error !== null && "status" in error
    ? Number(error.status)
    : 0;
}

function codeOf(error: unknown): string {
  if (typeof error !== "object" || error === null) {
    return "";
  }
  const record = error as { code?: unknown; body?: { code?: unknown }; data?: { code?: unknown } };
  const code = record.code ?? record.body?.code ?? record.data?.code;
  return typeof code === "string" ? code : "";
}

const codeKinds: Partial<Record<string, TeamMeetingsErrorKind>> = {
  "TeamMeetings:STALE_VERSION": "conflict",
  // The agenda changed under the reader: the same answer as a stale version.
  "TeamMeetings:AGENDA_ORDER_MISMATCH": "conflict",
  "TeamMeetings:AGENDA_ITEM_NOT_FOUND": "conflict",
  "TeamMeetings:AGENDA_ITEM_NOT_ACCEPTED": "conflict",
  "TeamMeetings:AGENDA_ITEM_ALREADY_ACCEPTED": "conflict",
  "TeamMeetings:MEETING_NOT_FOUND": "notFound",
  "TeamMeetings:NOT_ALLOWED": "notAllowed",
  "TeamMeetings:LINK_UNAVAILABLE": "linkUnavailable",
  "TeamMeetings:STAFF_UNAVAILABLE": "staffUnavailable",
  "TeamMeetings:OWNER_NOT_PARTICIPANT": "ownerNotParticipant",
  "TeamMeetings:STAFF_PROFILE_REQUIRED": "staffProfileRequired",
  "TeamMeetings:ORGANIZER_REQUIRED": "organizerRequired",
  "TeamMeetings:IDEMPOTENCY_KEY_REUSED": "keyReused",
  "TeamMeetings:MEETING_LIMIT_EXCEEDED": "meetingLimit",
  "TeamMeetings:PARTICIPANT_LIMIT_EXCEEDED": "participantLimit",
  "TeamMeetings:AGENDA_LIMIT_EXCEEDED": "agendaLimit",
  "TeamMeetings:MEETING_CLOSED": "closed",
  "TeamMeetings:MEETING_NOT_CLOSED": "notClosed",
  "TeamMeetings:AGENDA_ITEM_HAS_RECORDS": "itemHasRecords",
  // A 404 about one decision, not about the meeting: the meeting stays on screen.
  "TeamMeetings:DECISION_NOT_FOUND": "decisionGone",
  "TeamMeetings:DECISION_LIMIT_EXCEEDED": "decisionLimit",
  "TeamMeetings:DECISION_ALREADY_CORRECTED": "conflict",
  "TeamMeetings:ACTION_LIMIT_EXCEEDED": "actionLimit",
  "TeamMeetings:ACTION_ALREADY_LINKED": "actionAlreadyLinked",
  "TeamMeetings:ACTION_ORIGIN_NOT_FOUND": "actionOriginGone",
  // A 403 about Tasks, not about Meetings: the meeting stays on screen.
  "TeamMeetings:TASKS_UNAVAILABLE": "tasksUnavailable",
  "TeamMeetings:TASK_UNAVAILABLE": "taskUnavailable",
  "TeamMeetings:TASK_LINK_REFUSED": "taskLinkRefused",
  // Both are conflicts about sending minutes, not about the version of the meeting.
  "TeamMeetings:NO_MINUTES_RECIPIENTS": "noMinutesRecipients",
  "TeamMeetings:MINUTES_LIMIT_EXCEEDED": "minutesLimit",
};

/**
 * Maps an API failure to a localized state. A named rule wins over its HTTP status, so a refused
 * change (403 with a rule code) is not mistaken for losing access to the module.
 */
export function commandErrorKind(error: unknown): TeamMeetingsErrorKind {
  const status = statusOf(error);
  return (
    codeKinds[codeOf(error)] ??
    (status === 400
      ? "invalid"
      : status === 401 || status === 403
        ? "denied"
        : status === 404
          ? "notFound"
          : status === 409
            ? "conflict"
            : "failed")
  );
}

const reloadKinds: readonly (TeamMeetingsErrorKind | "")[] = [
  "conflict",
  "notAllowed",
  "notClosed",
  "itemHasRecords",
  "decisionGone",
  "actionOriginGone",
];
/**
 * Failures after which the loaded meeting is out of date and reloading is the way forward.
 * `closed` is not among them: the page reloads a closed meeting by itself.
 */
export const needsReload = (kind: TeamMeetingsErrorKind | "") => reloadKinds.includes(kind);

/** Shown in the reader's own timezone, like the `datetime-local` fields that record it. */
export function formatInstant(value: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(value)
  );
}

/** `datetime-local` value of an instant in the browser's own timezone. */
export function toLocalInput(value: string | Date): string {
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** The instant a `datetime-local` value names in the browser's timezone; `null` when unusable. */
export function fromLocalInput(value: string): string | null {
  const date = new Date(value);
  return value && !Number.isNaN(date.getTime()) ? date.toISOString() : null;
}

/** A long text shortened for a label; the full text stays where it was recorded. */
export const excerpt = (text: string, max = 80) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

export const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match
  );
