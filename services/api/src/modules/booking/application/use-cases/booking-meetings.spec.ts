import type { TransactionContext } from "@corely/kernel";
import { describe, expect, it } from "vitest";
import { mock } from "vitest-mock-extended";
import type { BookingEntity } from "../../domain/booking.entities";
import type { BookingMeetingRecord } from "../ports/booking-meeting-store.port";
import {
  BOOKING_MEETING_CHANGED,
  BOOKING_MEETING_RECONCILE,
  BookingMeetings,
} from "./booking-meetings";

type Deps = ConstructorParameters<typeof BookingMeetings>;
const scope = {
  tenantId: "tenant",
  workspaceId: "workspace",
  userId: "coach",
  bookingId: "booking",
};
const manual = { provider: "manual", joinUrl: "https://video.example.test/session" } as const;
const google = { provider: "google_meet" } as const;

function fixture() {
  const bookings = mock<Deps[0]>();
  const holds = mock<Deps[1]>();
  const storage = mock<Deps[2]>();
  const workspaces = mock<Deps[3]>();
  const entitlements = mock<Deps[4]>();
  const connection = mock<Deps[5]>();
  const calendar = mock<Deps[6]>();
  const audit = mock<Deps[8]>();
  const outbox = mock<Deps[9]>();
  const uow = mock<Deps[10]>();
  const tx = mock<TransactionContext>();
  const booking = mock<BookingEntity>({
    id: scope.bookingId,
    workspaceId: scope.workspaceId,
    status: "CONFIRMED",
    startAt: new Date("2030-01-03T09:00:00Z"),
    endAt: new Date("2030-01-03T10:00:00Z"),
    holdId: "hold",
  });
  let record: BookingMeetingRecord = { hostUserId: scope.userId };
  storage.get.mockImplementation(async () => structuredClone(record));
  storage.set.mockImplementation(async (_scope, value) => {
    record = structuredClone(value);
  });
  bookings.findById.mockResolvedValue(booking);
  holds.get.mockResolvedValue(mock({ status: "CONFIRMED", confirmedBookingId: scope.bookingId }));
  workspaces.execute.mockResolvedValue({ name: "Test", canManage: false });
  entitlements.isAppEnabled.mockResolvedValue(true);
  connection.isConfigured.mockReturnValue(true);
  connection.account.mockResolvedValue({ sub: "provider-account", email: "coach@example.test" });
  calendar.ensure.mockResolvedValue("https://meet.google.com/abc-defg-hij");
  uow.withinTransaction.mockImplementation((run) => run(tx));
  const service = new BookingMeetings(
    bookings,
    holds,
    storage,
    workspaces,
    entitlements,
    connection,
    calendar,
    { now: () => new Date("2030-01-01T10:00:00Z") },
    audit,
    outbox,
    uow
  );
  return { service, booking, audit, outbox, connection, calendar };
}

describe("appointment meeting setup", () => {
  it("publishes a manual link once without putting the URL in the audit or event", async () => {
    const { service, audit, outbox, booking } = fixture();
    await expect(service.save(scope.bookingId, manual, scope)).resolves.toMatchObject({
      meeting: manual,
    });
    await service.save(scope.bookingId, manual, scope);
    expect(audit.log).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue.mock.calls[0]?.[0]).toMatchObject({
      eventType: BOOKING_MEETING_CHANGED,
      payload: { bookingId: scope.bookingId, workspaceId: scope.workspaceId },
    });
    expect(JSON.stringify([...audit.log.mock.calls, ...outbox.enqueue.mock.calls])).not.toContain(
      manual.joinUrl
    );
    booking.status = "CANCELLED";
    await expect(service.linkForGuest(scope)).resolves.toEqual({
      link: null,
      allowsServiceLink: false,
    });
    await expect(service.save(scope.bookingId, manual, scope)).rejects.toMatchObject({
      status: 409,
    });
  });

  it("denies other workspace members and refuses writes across workspaces before using Google", async () => {
    const { service, calendar } = fixture();
    await expect(service.get(scope.bookingId, { ...scope, userId: "other" })).rejects.toMatchObject(
      { status: 403 }
    );
    await expect(
      service.save(scope.bookingId, google, { ...scope, workspaceId: "other" })
    ).rejects.toMatchObject({ status: 404 });
    expect(calendar.ensure).not.toHaveBeenCalled();
  });

  it("retries a pending conference with the reserved Google event and syncs schedule changes", async () => {
    const { service, calendar, outbox, booking } = fixture();
    calendar.ensure.mockResolvedValueOnce(null);
    await expect(service.save(scope.bookingId, google, scope)).resolves.toMatchObject({
      googlePending: true,
      meeting: null,
    });
    expect(outbox.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: BOOKING_MEETING_RECONCILE }),
      expect.anything()
    );
    await service.synchronize(scope, true);
    const eventId = calendar.ensure.mock.calls[0]?.[1].eventId;
    expect(calendar.ensure.mock.calls[1]?.[1].eventId).toBe(eventId);
    await expect(service.get(scope.bookingId, scope)).resolves.toMatchObject({
      googlePending: false,
      meeting: { provider: "google_meet" },
    });
    booking.endAt = new Date("2030-01-03T11:00:00Z");
    await expect(service.linkForGuest(scope)).resolves.toEqual({
      link: null,
      allowsServiceLink: false,
    });
    await service.synchronize(scope, true);
    expect(calendar.ensure).toHaveBeenLastCalledWith(
      expect.objectContaining({ userId: "coach" }),
      expect.objectContaining({ eventId, endAt: booking.endAt })
    );
    await expect(service.linkForGuest(scope)).resolves.toMatchObject({
      link: { provider: "google_meet" },
    });
    booking.status = "CANCELLED";
    await service.synchronize(scope, false);
    expect(calendar.cancel).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "coach" }),
      expect.objectContaining({ eventId })
    );
  });

  it("schedules durable cleanup before the first Calendar request", async () => {
    const { service, calendar, outbox, booking } = fixture();
    calendar.ensure.mockImplementationOnce(async () => {
      expect(outbox.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: BOOKING_MEETING_RECONCILE,
          availableAt: new Date("2030-01-01T10:00:45Z"),
        }),
        expect.anything()
      );
      booking.status = "CANCELLED";
      throw new Error("Calendar response lost");
    });
    await expect(service.save(scope.bookingId, google, scope)).rejects.toThrow("lost");
    await service.synchronize(scope, true);
    expect(calendar.cancel).toHaveBeenCalledWith(
      expect.objectContaining({ userId: scope.userId }),
      expect.objectContaining({ eventId: calendar.ensure.mock.calls[0]?.[1].eventId })
    );
  });

  it("keeps a working manual link when Google fails", async () => {
    const { service, calendar } = fixture();
    await service.save(scope.bookingId, manual, scope);
    calendar.ensure.mockRejectedValueOnce(new Error("unavailable"));
    await expect(service.save(scope.bookingId, google, scope)).rejects.toThrow("unavailable");
    await expect(service.linkForGuest(scope)).resolves.toMatchObject({ link: manual });
    await expect(service.save(scope.bookingId, manual, scope)).resolves.toMatchObject({
      googlePending: false,
    });
  });
});
