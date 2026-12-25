import { isSameDay } from "date-fns";

import { CRM_DEAL_INACTIVITY_MS } from "@corely/contracts";

export function isPastActivityDeadline(due: Date, now: Date) {
  return due.getTime() < now.getTime();
}

export function isActivityToday(due: Date, now: Date) {
  return isSameDay(due, now);
}

export function isInactiveSince(lastActivity: Date, now: Date) {
  return now.getTime() - lastActivity.getTime() > CRM_DEAL_INACTIVITY_MS;
}
