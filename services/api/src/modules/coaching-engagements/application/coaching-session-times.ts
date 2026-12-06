interface AppointmentTimes {
  startAt: Date;
  endAt: Date;
}

export function coachingSessionTimes(
  session: AppointmentTimes,
  hold: AppointmentTimes,
  booking: AppointmentTimes
): AppointmentTimes {
  // The original hold includes staff buffers that the session itself does not include.
  const before = Math.max(0, session.startAt.getTime() - hold.startAt.getTime());
  const after = Math.max(0, hold.endAt.getTime() - session.endAt.getTime());
  const startAt = new Date(booking.startAt.getTime() + before);
  const endAt = new Date(booking.endAt.getTime() - after);
  return startAt < endAt ? { startAt, endAt } : booking;
}

export function coachingPrepDueAt(startAt: Date, hoursBeforeSession?: number | null): Date {
  return new Date(startAt.getTime() - (hoursBeforeSession ?? 0) * 60 * 60_000);
}
