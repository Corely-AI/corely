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
