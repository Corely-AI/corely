import {
  OperationalRequestRoutingMissingCode,
  resolveCorelyLocale,
  type ShiftConflictCode,
} from "@corely/contracts";
import messages from "./locales/shift-requests-copy.json";
import { statusOf } from "./shifts-copy";
import { ShiftRequestNotSubmitted } from "./shift-requests-client";

export type ShiftRequestsCopy = typeof messages.en;
const catalogs: Partial<Record<string, ShiftRequestsCopy>> = messages;

/** SHIFT-04 staff copy for every Corely locale; unknown locales fall back to English. */
export function shiftRequestsCopy(locale: string | undefined): ShiftRequestsCopy {
  return catalogs[resolveCorelyLocale(locale)] ?? messages.en;
}

/** Caller's own soft conflicts on a claimable shift, in plain words (no other staff detail). */
export function warningText(t: ShiftRequestsCopy, codes: readonly ShiftConflictCode[]): string {
  return codes
    .map((code) =>
      code === "OUTSIDE_WORKING_PATTERN" || code === "PATTERN_NOT_EFFECTIVE"
        ? t[`warning${code}`]
        : code
    )
    .join(", ");
}

function errorCode(error: unknown): string {
  if (typeof error !== "object" || error === null || !("body" in error)) {
    return "";
  }
  const { body } = error;
  return typeof body === "object" &&
    body !== null &&
    "code" in body &&
    typeof body.code === "string"
    ? body.code
    : "";
}

/** Maps a failed proposal to staff-facing copy; Shifts reasons stay coarse. */
export function proposalError(t: ShiftRequestsCopy, error: unknown): string {
  if (error instanceof ShiftRequestNotSubmitted) {
    return errorCode(error.failure) === OperationalRequestRoutingMissingCode
      ? `${t.errorDraftSaved} ${t.errorRouting}`
      : t.errorDraftSaved;
  }
  const code = errorCode(error);
  if (code === OperationalRequestRoutingMissingCode) {
    return t.errorRouting;
  }
  if (code === "Shifts:ROSTER_CHANGED" || code === "Shifts:UNPUBLISHED_DRAFT_CHANGES") {
    return t.errorRosterChanged;
  }
  if (code === "Shifts:SHIFT_UNAVAILABLE") {
    return t.errorUnavailable;
  }
  if (code === "Shifts:ASSIGNMENT_BLOCKED") {
    return t.errorBlocked;
  }
  return [401, 403].includes(statusOf(error)) ? t.errorDenied : t.errorFailed;
}
