import type {
  TimeCorrection,
  TimeCorrectionView,
  TimeFreshness,
  TimeMonthView,
  TimeRecordView,
} from "@corely/contracts";
import { localDateOf } from "../domain/time-zone";
import { summarizeDays } from "../domain/working-time";
import type { ClockifyConnection } from "./ports/time-source-connection.port";
import type { TimeSourceState } from "./ports/time-repository.port";

export function freshnessOf(
  connection: ClockifyConnection | null,
  state: TimeSourceState
): TimeFreshness {
  return {
    provider: "clockify",
    connectionStatus: connection ? connection.status : "none",
    lastAttemptAt: state.lastAttemptAt,
    lastSuccessfulSyncAt: state.lastSuccessfulSyncAt,
    lastError: state.lastError,
    partial: state.partial,
    windowFrom: state.windowFrom,
    windowTo: state.windowTo,
  };
}

export function correctionWorkDate(correction: TimeCorrection, timeZone: string) {
  const start = correction.proposed?.startAt ?? correction.original?.startAt;
  return start ? localDateOf(start, timeZone) : null;
}

/**
 * Correction reasons and decision notes are private to the requester and reviewers.
 * Every other projection receives null for both.
 */
export function correctionView(
  correction: TimeCorrection,
  staffName: string,
  timeZone: string,
  showPrivate: boolean
): TimeCorrectionView {
  return {
    ...correction,
    reason: showPrivate ? correction.reason : null,
    decisionNote: showPrivate ? correction.decisionNote : null,
    staffName,
    workDate: correctionWorkDate(correction, timeZone),
  };
}

export function monthView(input: {
  staff: { id: string; displayName: string };
  month: string;
  timeZone: string;
  linked: boolean;
  views: TimeRecordView[];
  corrections: TimeCorrection[];
  freshness: TimeFreshness;
  canCorrect: boolean;
  showPrivate: (correction: TimeCorrection) => boolean;
  now: string;
}): TimeMonthView {
  // Records are already bounded to the month plus a margin; the margin only informs overlap and
  // work-period flags at the month edges and is filtered out here.
  const views = input.views.filter((record) => record.workDate.startsWith(input.month));
  const currentRecordIds = new Set(views.map((view) => view.id));
  const summary = summarizeDays(views);
  return {
    staff: input.staff,
    month: input.month,
    timeZone: input.timeZone,
    linked: input.linked,
    workedSeconds: summary.workedSeconds,
    breakSeconds: summary.breakSeconds,
    days: summary.days,
    corrections: input.corrections
      .filter(
        (correction) =>
          (correction.status === "pending" &&
            correction.recordId !== null &&
            currentRecordIds.has(correction.recordId)) ||
          [correction.original?.startAt, correction.proposed?.startAt].some(
            (start) => start && localDateOf(start, input.timeZone).startsWith(input.month)
          )
      )
      .sort((a, b) => b.requestedAt.localeCompare(a.requestedAt) || a.id.localeCompare(b.id))
      .map((correction) =>
        correctionView(
          correction,
          input.staff.displayName,
          input.timeZone,
          input.showPrivate(correction)
        )
      ),
    freshness: input.freshness,
    canCorrect: input.canCorrect,
    evaluatedAt: input.now,
  };
}
