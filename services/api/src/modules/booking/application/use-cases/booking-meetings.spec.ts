import type { TransactionContext } from "@corely/kernel";
import { describe, expect, it } from "vitest";
import { mock } from "vitest-mock-extended";
import type { BookingEntity } from "../../domain/booking.entities";
import type { BookingMeetingRecord } from "../ports/booking-meeting-store.port";
import {
  BOOKING_MEETING_CALENDAR_CLEANUP,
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
const googleJoinUrl = "https://meet.google.com/abc-defg-hij";

function fixture({ enabled = true, legacy = false } = {}) {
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
  const coachingHosts = mock<Deps[11]>();
  const tx = mock<TransactionContext>();
  const booking = mock<BookingEntity>({
    id: scope.bookingId,
    workspaceId: scope.workspaceId,
    status: "CONFIRMED",
    startAt: new Date("2030-01-03T09:00:00Z"),
    endAt: new Date("2030-01-03T10:00:00Z"),
    holdId: "hold",
    createdByUserId: "service-approver",
  });
  let record: BookingMeetingRecord = legacy ? {} : { hostUserId: scope.userId };
  storage.get.mockImplementation(async () => structuredClone(record));
  storage.set.mockImplementation(async (_scope, value) => {
    record = structuredClone(value);
  });
  bookings.findById.mockResolvedValue(booking);
  holds.get.mockResolvedValue(
    mock({
      id: "hold",
      status: "CONFIRMED",
      confirmedBookingId: scope.bookingId,
      bookedByPartyId: "client",
    })
  );
  coachingHosts.hostForHold.mockResolvedValue(scope.userId);
  workspaces.execute.mockResolvedValue({ name: "Test", canManage: false });
  entitlements.isAppEnabled.mockResolvedValue(true);
  connection.isConfigured.mockReturnValue(true);
  connection.account.mockResolvedValue({ sub: "provider-account", email: "coach@example.test" });
  calendar.ensure.mockResolvedValue(googleJoinUrl);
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
    uow,
    coachingHosts,
    mock<Deps[12]>({ COACHING_APPOINTMENT_PREP_ENABLED: enabled })
  );
  return { service, booking, audit, outbox, connection, calendar, coachingHosts, workspaces };
}

describe("appointment meeting setup", () => {
  it("queues cleanup for the original Calendar event when a different manual link replaces it", async () => {
    const { service, calendar, outbox, booking } = fixture();
    await service.save(scope.bookingId, google, scope);
    const [, { accountId, eventId }] = calendar.ensure.mock.calls[0];
    const calendarEvent = { eventId, accountId, userId: scope.userId };
    await expect(service.save(scope.bookingId, manual, scope)).resolves.toMatchObject({
      meeting: manual,
    });

    booking.endAt = new Date("2030-01-03T11:00:00Z");
    await service.synchronize(scope, false);
    expect(calendar.ensure).toHaveBeenCalledTimes(1);
    await expect(service.linkForGuest(scope)).resolves.toMatchObject({ link: manual });
    expect(outbox.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: BOOKING_MEETING_CALENDAR_CLEANUP,
        payload: {
          bookingId: scope.bookingId,
          workspaceId: scope.workspaceId,
          calendarEvent,
        },
      }),
      expect.anything()
    );
    expect(calendar.cancel).not.toHaveBeenCalled();

    await service.cleanupCalendarEvent({ ...scope, workspaceId: "other-workspace" }, calendarEvent);
    expect(calendar.cancel).not.toHaveBeenCalled();

    await service.save(scope.bookingId, google, scope);
    const [, next] = calendar.ensure.mock.calls[1];
    expect(next.eventId).not.toBe(eventId);
    await service.cleanupCalendarEvent(scope, { ...calendarEvent, eventId: next.eventId });
    expect(calendar.cancel).not.toHaveBeenCalled();
    await service.cleanupCalendarEvent(scope, calendarEvent);
    expect(calendar.cancel).toHaveBeenCalledOnce();
    expect(calendar.cancel).toHaveBeenCalledWith(scope, calendarEvent);
  });

  it("keeps Calendar access when the manual link points to the same Meet room", async () => {
    const { service, calendar, outbox, booking } = fixture();
    await service.save(scope.bookingId, google, scope);
    const sameRoom = { provider: "manual", joinUrl: `${googleJoinUrl}/?authuser=0` } as const;
    await expect(service.save(scope.bookingId, sameRoom, scope)).resolves.toMatchObject({
      meeting: sameRoom,
    });
    expect(outbox.enqueue).not.toHaveBeenCalledWith(
      expect.objectContaining({ eventType: BOOKING_MEETING_CALENDAR_CLEANUP }),
      expect.anything()
    );

    booking.status = "CANCELLED";
    await service.synchronize(scope, false);
    expect(calendar.cancel).toHaveBeenCalledOnce();
    expect(calendar.cancel).toHaveBeenCalledWith(
      scope,
      expect.objectContaining({ eventId: calendar.ensure.mock.calls[0]?.[1].eventId })
    );
  });

  it("cleans up an in-flight Google request that completes after a manual replacement", async () => {
    const { service, calendar, outbox } = fixture();
    calendar.ensure.mockImplementationOnce(async () => {
      await service.save(scope.bookingId, manual, scope);
      return googleJoinUrl;
    });

    await expect(service.save(scope.bookingId, google, scope)).resolves.toMatchObject({
      meeting: manual,
      googlePending: false,
    });
    const cleanupEvents = outbox.enqueue.mock.calls
      .map(([event]) => event)
      .filter(({ eventType }) => eventType === BOOKING_MEETING_CALENDAR_CLEANUP);
    const eventId = calendar.ensure.mock.calls[0]?.[1].eventId;
    expect(cleanupEvents).toMatchObject([
      {
        payload: { calendarEvent: { eventId } },
        availableAt: new Date("2030-01-01T10:00:45Z"),
        dispatch: "outbox-only",
      },
      { payload: { calendarEvent: { eventId } } },
    ]);
    expect(cleanupEvents[1]?.availableAt).toBeUndefined();
  });

  it("keeps appointment meeting writes disabled during a mixed-version rollout", async () => {
    const { service, outbox, calendar, connection } = fixture({ enabled: false });
    await expect(service.save(scope.bookingId, manual, scope)).rejects.toMatchObject({
      status: 404,
    });
    await expect(service.save(scope.bookingId, google, scope)).rejects.toMatchObject({
      status: 404,
    });
    await expect(service.startGoogle(scope.bookingId, scope)).rejects.toMatchObject({
      status: 404,
    });
    expect(outbox.enqueue).not.toHaveBeenCalled();
    expect(calendar.ensure).not.toHaveBeenCalled();
    expect(connection.start).not.toHaveBeenCalled();
  });

  it("uses the immutable checkout coach for an appointment confirmed before host assignments", async () => {
    const { service, coachingHosts, calendar, workspaces } = fixture({ legacy: true });
    workspaces.execute.mockResolvedValue({ name: "Test", canManage: true });
    await expect(
      service.save(scope.bookingId, google, { ...scope, userId: "service-approver" })
    ).rejects.toMatchObject({ status: 403 });
    expect(calendar.ensure).not.toHaveBeenCalled();
    await expect(service.save(scope.bookingId, google, scope)).resolves.toMatchObject({
      meeting: { provider: "google_meet" },
    });
    expect(coachingHosts.hostForHold).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: scope.workspaceId,
        holdId: "hold",
        clientPartyId: "client",
      }),
      undefined
    );
  });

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
    await expect(service.allowsLegacyLinkForStaff(scope)).resolves.toBe(true);
    await expect(service.linkForGuest(scope)).resolves.toEqual({
      link: null,
      allowsServiceLink: false,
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
    await expect(service.allowsLegacyLinkForStaff(scope)).resolves.toBe(false);
    const originalLink = await service.linkForGuest(scope);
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
    expect(outbox.enqueue).toHaveBeenLastCalledWith(
      expect.objectContaining({
        eventType: BOOKING_MEETING_CHANGED,
        payload: expect.objectContaining({ version: originalLink.link?.version }),
      }),
      expect.anything()
    );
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

  it("cleans up a cancelled appointment after the Calendar host leaves the workspace", async () => {
    const { service, calendar, booking, workspaces } = fixture();
    await service.save(scope.bookingId, google, scope);
    booking.status = "CANCELLED";
    workspaces.execute.mockRejectedValue(new Error("Workspace membership ended"));
    await service.synchronize(scope, false);
    expect(calendar.cancel).toHaveBeenCalledOnce();
  });

  it("keeps a working manual link when Google fails", async () => {
    const { service, calendar, outbox } = fixture();
    await service.save(scope.bookingId, manual, scope);
    calendar.ensure.mockRejectedValueOnce(new Error("unavailable"));
    await expect(service.save(scope.bookingId, google, scope)).rejects.toThrow("unavailable");
    await expect(service.linkForGuest(scope)).resolves.toMatchObject({ link: manual });
    await expect(service.save(scope.bookingId, manual, scope)).resolves.toMatchObject({
      googlePending: false,
    });
    expect(outbox.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: BOOKING_MEETING_CALENDAR_CLEANUP }),
      expect.anything()
    );
  });
});
