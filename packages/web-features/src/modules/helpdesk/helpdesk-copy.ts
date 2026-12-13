import { resolveCorelyLocale, type SupportTicketStatus } from "@corely/contracts";
import messages from "./locales/helpdesk-copy.json";

export type HelpdeskCopy = typeof messages.en;
const catalogs: Partial<Record<string, HelpdeskCopy>> = messages;

export function helpdeskCopy(locale: string | undefined): HelpdeskCopy {
  return catalogs[resolveCorelyLocale(locale)] ?? messages.en;
}

/** Replaces `{name}` placeholders. Values are inserted as plain text. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match
  );
}

export function statusOf(error: unknown): number {
  return typeof error === "object" && error !== null && "status" in error
    ? Number(error.status)
    : 0;
}

const helpdeskCode = /Helpdesk:[A-Z_]+/;

/** The `Helpdesk:*` code of an API failure, wherever the error envelope carries it. */
export function helpdeskErrorCode(error: unknown): string {
  if (typeof error !== "object" || error === null) {
    return "";
  }
  const body = "body" in error ? error.body : undefined;
  try {
    return helpdeskCode.exec(JSON.stringify(body ?? ""))?.[0] ?? "";
  } catch {
    return "";
  }
}

export type HelpdeskErrorKind =
  | "stale"
  | "transition"
  | "closed"
  | "draftChanged"
  | "invalid"
  | "denied"
  | "notFound"
  | "failed";

export function helpdeskErrorKind(error: unknown): HelpdeskErrorKind {
  const status = statusOf(error);
  const code = helpdeskErrorCode(error);
  if (status === 409) {
    return code === "Helpdesk:INVALID_STATUS_TRANSITION"
      ? "transition"
      : code === "Helpdesk:TICKET_CLOSED"
        ? "closed"
        : code === "Helpdesk:DRAFT_SOURCE_CHANGED"
          ? "draftChanged"
          : "stale";
  }
  return status === 400
    ? "invalid"
    : status === 401 || status === 403
      ? "denied"
      : status === 404
        ? "notFound"
        : "failed";
}

export function errorText(t: HelpdeskCopy, kind: HelpdeskErrorKind): string {
  return t.errors[kind];
}

/** Mirrors the server lifecycle so only valid next statuses are offered. */
export const supportStatusTransitions: Record<SupportTicketStatus, SupportTicketStatus[]> = {
  NEW: ["IN_PROGRESS", "WAITING", "RESOLVED"],
  IN_PROGRESS: ["WAITING", "RESOLVED"],
  WAITING: ["IN_PROGRESS", "RESOLVED"],
  RESOLVED: ["CLOSED", "REOPENED"],
  CLOSED: ["REOPENED"],
  REOPENED: ["IN_PROGRESS", "WAITING", "RESOLVED"],
};

/** Instants are shown in the viewer's own timezone, with the zone named. */
export function formatInstant(value: string, locale: string, withZone = false): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: withZone ? undefined : "medium",
    timeStyle: withZone ? undefined : "short",
    ...(withZone
      ? {
          year: "numeric",
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          timeZoneName: "short",
        }
      : {}),
  }).format(new Date(value));
}

/** The viewer's local civil date, `days` away from today. */
export function localDate(days = 0, now = new Date()): string {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

export type SupportMember = { userId: string; name: string };

export function memberName(
  t: HelpdeskCopy,
  members: SupportMember[] | undefined,
  userId: string | null | undefined,
  currentUserId?: string
): string {
  if (!userId) {
    return t.unassigned;
  }
  if (userId === currentUserId) {
    return t.you;
  }
  return members?.find((member) => member.userId === userId)?.name ?? t.unknownMember;
}
