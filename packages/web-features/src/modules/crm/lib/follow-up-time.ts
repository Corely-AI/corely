import { isSameDay } from "date-fns";

const ACTIVITY_INACTIVITY_MS = 10 * 24 * 60 * 60 * 1000;

export function isPastActivityDeadline(due: Date, now: Date) {
  return due.getTime() < now.getTime();
}

export function isActivityToday(due: Date, now: Date) {
  return isSameDay(due, now);
}

export function isInactiveSince(lastActivity: Date, now: Date) {
  return now.getTime() - lastActivity.getTime() > ACTIVITY_INACTIVITY_MS;
}
