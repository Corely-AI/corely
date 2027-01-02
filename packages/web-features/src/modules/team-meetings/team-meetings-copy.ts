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

/** Failures after which the loaded meeting is out of date and reloading is the way forward. */
export const needsReload = (kind: TeamMeetingsErrorKind | "") =>
  kind === "conflict" || kind === "notAllowed";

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

export const fill = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match
  );
