import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import type { CoachingEngagementStatus } from "@corely/contracts";

export interface CoachingProgrammePlan {
  sessionCount: number;
  intervalWeeks: number;
  timezone: string;
}

type SessionCount = Pick<CoachingProgrammePlan, "sessionCount">;

type ProgrammeSession = {
  id: string;
  status: "scheduled" | "completed" | "cancelled";
  startAt: Date;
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

const completedSessions = (sessions: ProgrammeSession[]) =>
  sessions.filter(({ status }) => status === "completed");

const allSessionsHeld = (plan: SessionCount, sessions: ProgrammeSession[]) =>
  completedSessions(sessions).length >= plan.sessionCount;

/**
 * The session held last decides when a programme ends. An earlier debrief that the client skipped
 * does not keep it open. The coach can mark sessions complete in any order.
 */
const isLastDebriefSubmitted = (sessions: ProgrammeSession[], submittedSessionId?: string) => {
  const last = completedSessions(sessions).reduce((latest, session) =>
    session.startAt > latest.startAt ? session : latest
  );
  return last.id === submittedSessionId || Boolean(last.debriefSubmittedAt);
};

/** Expects the sessions as they are after the completion. */
export function statusAfterSession(
  plan: SessionCount | undefined,
  sessions: ProgrammeSession[],
  hasDebrief: boolean
): CoachingEngagementStatus {
  if (plan && !allSessionsHeld(plan, sessions)) {
    return "confirmed";
  }
  return !hasDebrief || (plan && isLastDebriefSubmitted(sessions))
    ? "completed"
    : "debrief_pending";
}

export function statusAfterDebrief(
  current: CoachingEngagementStatus,
  plan: SessionCount | undefined,
  sessions: ProgrammeSession[],
  submittedSessionId: string
): CoachingEngagementStatus {
  if (!plan) {
    return "completed";
  }
  return allSessionsHeld(plan, sessions) && isLastDebriefSubmitted(sessions, submittedSessionId)
    ? "completed"
    : current;
}
