import type { AppointmentMeeting } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

export const BOOKING_MEETING_STORE = Symbol("booking/meeting-store");

export type BookingMeetingScope = { tenantId: string; workspaceId: string; bookingId: string };

export type BookingCalendarEvent = { userId: string; accountId: string; eventId: string };

export type BookingMeetingRecord = {
  hostUserId?: string;
  link?: AppointmentMeeting & { version: string };
  google?: BookingCalendarEvent & {
    pending: boolean;
    startAt?: string;
    endAt?: string;
  };
};

export interface BookingMeetingStorePort {
  get(scope: BookingMeetingScope, tx?: TransactionContext): Promise<BookingMeetingRecord>;
  set(
    scope: BookingMeetingScope,
    value: BookingMeetingRecord,
    tx: TransactionContext
  ): Promise<void>;
}
