import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import type { CoachingEngagementStatus } from "@corely/contracts";

export interface CoachingProgrammePlan {
  sessionCount: number;
  intervalWeeks: number;
  timezone: string;
}

type ProgrammeSession = {
  id: string;
  status: "scheduled" | "completed" | "cancelled";
  completedAt: Date | null;
  debriefSubmittedAt: Date | null;
};

/** Keeps the local weekday and hour of the first session, including across clock changes. */
export function programmeSessionStart(
  firstStartAt: Date,
  sequenceNo: number,
  { intervalWeeks, timezone }: CoachingProgrammePlan
): Date {
  const [date, time] = formatInTimeZone(firstStartAt, timezone, "yyyy-MM-dd HH:mm:ss").split(" ");
  const day = new Date(`${date}T00:00:00.000Z`);
  day.setUTCDate(day.getUTCDate() + (sequenceNo - 1) * intervalWeeks * 7);
  return fromZonedTime(`${day.toISOString().slice(0, 10)}T${time}`, timezone);
}

const completedCount = (sessions: ProgrammeSession[]) =>
  sessions.filter(({ status }) => status === "completed").length;

/** Whether sessions are left after the given one is completed. */
export function hasRemainingProgrammeSessions(
  plan: Pick<CoachingProgrammePlan, "sessionCount"> | undefined,
  sessions: ProgrammeSession[],
  completingSessionId: string
): boolean {
  if (!plan) {
    return false;
  }
  const others = sessions.filter(({ id }) => id !== completingSessionId);
  return completedCount(others) + 1 < plan.sessionCount;
}

/**
 * After every session took place, the debrief of the latest one completes the engagement. An
 * earlier debrief that the client skipped does not keep the programme open.
 */
export function statusAfterDebrief(
  current: CoachingEngagementStatus,
  plan: Pick<CoachingProgrammePlan, "sessionCount"> | undefined,
  sessions: ProgrammeSession[],
  submittedSessionId: string
): CoachingEngagementStatus {
  if (!plan) {
    return "completed";
  }
  const [latest] = sessions
    .filter(({ status }) => status === "completed")
    .sort((left, right) => Number(right.completedAt) - Number(left.completedAt));
  const settled =
    completedCount(sessions) >= plan.sessionCount &&
    (latest.id === submittedSessionId || Boolean(latest.debriefSubmittedAt));
  return settled ? "completed" : current;
}
