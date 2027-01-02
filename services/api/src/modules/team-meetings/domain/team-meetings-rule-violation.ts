/**
 * Deterministic meeting rule failures. `kind` lets adapters map without inspecting messages:
 * `invalid` → 400, `conflict` → 409, `not-found` → 404, `forbidden` → 403.
 */
export type TeamMeetingsRuleCode =
  | "MEETING_LIMIT_EXCEEDED"
  | "PARTICIPANT_LIMIT_EXCEEDED"
  | "AGENDA_LIMIT_EXCEEDED"
  | "ORGANIZER_REQUIRED"
  | "STAFF_UNAVAILABLE"
  | "STAFF_PROFILE_REQUIRED"
  | "OWNER_NOT_PARTICIPANT"
  | "AGENDA_ITEM_NOT_FOUND"
  | "AGENDA_ITEM_NOT_ACCEPTED"
  | "AGENDA_ITEM_ALREADY_ACCEPTED"
  | "AGENDA_ORDER_MISMATCH"
  | "LINK_UNAVAILABLE"
  | "MEETING_CLOSED"
  | "MEETING_NOT_CLOSED"
  | "AGENDA_ITEM_HAS_RECORDS"
  | "DECISION_NOT_FOUND"
  | "DECISION_LIMIT_EXCEEDED"
  | "DECISION_ALREADY_CORRECTED"
  | "ACTION_LIMIT_EXCEEDED"
  | "ACTION_ALREADY_LINKED"
  | "ACTION_ORIGIN_NOT_FOUND"
  | "TASKS_UNAVAILABLE"
  | "TASK_UNAVAILABLE"
  | "TASK_LINK_REFUSED"
  | "MINUTES_LIMIT_EXCEEDED"
  | "NO_MINUTES_RECIPIENTS"
  | "NOT_ALLOWED";

const kinds: Record<TeamMeetingsRuleCode, "invalid" | "conflict" | "not-found" | "forbidden"> = {
  MEETING_LIMIT_EXCEEDED: "invalid",
  PARTICIPANT_LIMIT_EXCEEDED: "invalid",
  AGENDA_LIMIT_EXCEEDED: "invalid",
  ORGANIZER_REQUIRED: "forbidden",
  STAFF_UNAVAILABLE: "invalid",
  STAFF_PROFILE_REQUIRED: "forbidden",
  OWNER_NOT_PARTICIPANT: "invalid",
  AGENDA_ITEM_NOT_FOUND: "not-found",
  AGENDA_ITEM_NOT_ACCEPTED: "conflict",
  AGENDA_ITEM_ALREADY_ACCEPTED: "conflict",
  AGENDA_ORDER_MISMATCH: "conflict",
  LINK_UNAVAILABLE: "invalid",
  MEETING_CLOSED: "conflict",
  MEETING_NOT_CLOSED: "conflict",
  AGENDA_ITEM_HAS_RECORDS: "conflict",
  DECISION_NOT_FOUND: "not-found",
  DECISION_LIMIT_EXCEEDED: "invalid",
  DECISION_ALREADY_CORRECTED: "conflict",
  ACTION_LIMIT_EXCEEDED: "invalid",
  ACTION_ALREADY_LINKED: "conflict",
  ACTION_ORIGIN_NOT_FOUND: "invalid",
  TASKS_UNAVAILABLE: "forbidden",
  TASK_UNAVAILABLE: "invalid",
  TASK_LINK_REFUSED: "conflict",
  MINUTES_LIMIT_EXCEEDED: "conflict",
  NO_MINUTES_RECIPIENTS: "conflict",
  NOT_ALLOWED: "forbidden",
};

export class TeamMeetingsRuleViolation extends Error {
  readonly kind: "invalid" | "conflict" | "not-found" | "forbidden";
  constructor(
    readonly code: TeamMeetingsRuleCode,
    message: string
  ) {
    super(message);
    this.name = "TeamMeetingsRuleViolation";
    this.kind = kinds[code];
  }
}
