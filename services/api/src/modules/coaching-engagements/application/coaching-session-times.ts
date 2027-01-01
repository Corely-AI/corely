import type { CoachingSessionRecord } from "../domain/coaching.types";

/** Follow-up programme sessions carry their own hold; the first one uses the checkout's. */
export function coachingSessionHoldId(
  session: { bookingHoldId?: string | null },
  checkout: { bookingHoldId: string }
): string {
  return session.bookingHoldId ?? checkout.bookingHoldId;
}

export interface AppointmentTimes {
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

type HoldAppointment = AppointmentTimes & {
  id: string;
  booking: (AppointmentTimes & { status: string }) | null;
};

type ArrangedSession = AppointmentTimes & {
  sequenceNo: number;
  status: "scheduled" | "completed";
};

/** Programme sessions that took place or still have a standing appointment. */
export function programmeAppointments(
  sessions: CoachingSessionRecord[],
  checkout: { bookingHoldId: string },
  holds: HoldAppointment[]
): ArrangedSession[] {
  const byId = new Map(holds.map((hold) => [hold.id, hold]));
  return sessions.flatMap((session): ArrangedSession[] => {
    const { sequenceNo } = session;
    if (session.status === "completed") {
      return [{ sequenceNo, startAt: session.startAt, endAt: session.endAt, status: "completed" }];
    }
    const hold = byId.get(coachingSessionHoldId(session, checkout));
    if (!hold?.booking || !["CONFIRMED", "COMPLETED"].includes(hold.booking.status)) {
      return [];
    }
    return [
      {
        sequenceNo,
        ...coachingSessionTimes(session, hold, hold.booking),
        status: "scheduled",
      },
    ];
  });
}
