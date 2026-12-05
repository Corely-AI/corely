import { ConflictException, ForbiddenException } from "@nestjs/common";
import { TimePeriodRuleError } from "../domain/time-period";

/** TIME-03 permission keys; both are danger grants (see time.permissions.ts). */
export const TIME_PERIOD_PERMISSIONS = {
  periodsReview: "time.periods.review",
  export: "time.export",
} as const;

const conflictCodes: Record<string, string> = {
  stale: "Time:PeriodStale",
  already_approved: "Time:PeriodAlreadyApproved",
  not_returnable: "Time:PeriodNotReturnable",
  blocked: "Time:PeriodBlocked",
  content_changed: "Time:PeriodContentChanged",
  warnings_not_acknowledged: "Time:PeriodWarningsNotAcknowledged",
};

/**
 * Map deterministic period rule errors to HTTP semantics. Conflict details (blocking items,
 * unacknowledged warnings) contain record and correction ids only, never reasons or notes.
 */
export function toPeriodHttpError(error: unknown): unknown {
  if (!(error instanceof TimePeriodRuleError)) {
    return error;
  }
  if (error.code === "own_period") {
    return new ForbiddenException({
      message: "You cannot review your own working-time period",
      code: "Time:OwnPeriod",
    });
  }
  return new ConflictException({
    message: `Time period conflict: ${error.code}`,
    code: conflictCodes[error.code] ?? "Time:PeriodConflict",
    details: error.details,
  });
}
