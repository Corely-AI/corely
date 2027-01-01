import { describe, expect, it } from "vitest";
import { mock } from "vitest-mock-extended";
import type { CoachingEngagementRecord, CoachingSessionRecord } from "../domain/coaching.types";
import type { CoachingBookingCheckout } from "../infrastructure/persist/coaching-booking-checkout.store";
import { PaidCoachingMeetings } from "./paid-coaching-meetings";

type Deps = ConstructorParameters<typeof PaidCoachingMeetings>;

describe("private coaching appointment meeting", () => {
  it("finds the ready notice for a confirmed checkout created before no-prep appointments were bound", async () => {
    const checkouts = mock<Deps[0]>();
    const repo = mock<Deps[1]>();
    const holds = mock<Deps[2]>();
    const meetings = mock<Deps[3]>();
    const now = new Date("2030-02-01T09:00:00Z");
    const service = new PaidCoachingMeetings(checkouts, repo, holds, meetings, { now: () => now });
    const scope = { tenantId: "tenant", workspaceId: "workspace" };
    const checkout = mock<CoachingBookingCheckout>({
      bookingHoldId: "hold",
      clientPartyId: "client",
      clientEmail: "guest@example.test",
      serviceOfferingId: "service",
      prep: undefined,
      programme: undefined,
    });
    checkouts.preparationForBooking.mockResolvedValue(null);
    checkouts.getByHold.mockResolvedValue({ engagementId: "engagement", checkout });
    repo.findEngagementById.mockResolvedValue(
      mock({
        id: "engagement",
        paymentStatus: "captured",
        contractStatus: "signed",
        archivedAt: null,
      })
    );
    holds.getConfirmedHoldForBooking.mockResolvedValue(
      mock({ id: "hold", bookedByPartyId: "client" })
    );
    holds.listAppointments.mockResolvedValue([
      mock({
        status: "CONFIRMED",
        booking: {
          id: "booking",
          status: "CONFIRMED",
          startAt: new Date("2030-02-03T09:00:00Z"),
          endAt: new Date("2030-02-03T10:00:00Z"),
        },
      }),
    ]);
    meetings.linkForGuest.mockResolvedValue({
      link: { provider: "manual", version: "version", joinUrl: "https://video.example.test/room" },
      allowsServiceLink: false,
    });
    await expect(service.readyNotice(scope, "booking")).resolves.toEqual({
      engagementId: "engagement",
      clientEmail: "guest@example.test",
      serviceId: "service",
      version: "version",
    });
    expect(checkouts.getByHold).toHaveBeenCalledWith({
      ...scope,
      holdId: "hold",
      clientPartyId: "client",
    });
  });

  it("keeps the existing session link until the booking owns the link", async () => {
    const checkouts = mock<Deps[0]>();
    const holds = mock<Deps[2]>();
    const meetings = mock<Deps[3]>();
    const now = new Date("2030-02-01T09:00:00Z");
    const service = new PaidCoachingMeetings(checkouts, mock<Deps[1]>(), holds, meetings, {
      now: () => now,
    });
    const scope = { tenantId: "tenant", workspaceId: "workspace" };
    const legacy = "https://video.example.test/legacy";
    const session = mock<CoachingSessionRecord>({
      engagementId: "engagement",
      sequenceNo: 1,
      bookingHoldId: null,
      meetingLink: legacy,
      startAt: now,
      endAt: now,
      createdAt: now,
      updatedAt: now,
      meetingIssuedAt: now,
      prepRequestedAt: null,
      prepSubmittedAt: null,
      debriefRequestedAt: null,
      debriefSubmittedAt: null,
      completedAt: null,
    });
    checkouts.getByEngagements.mockResolvedValue(
      new Map([["engagement", mock<CoachingBookingCheckout>({ bookingHoldId: "hold" })]])
    );
    holds.listAppointments.mockResolvedValue([
      mock({ id: "hold", booking: mock({ id: "booking" }) }),
    ]);
    meetings.linkForGuest.mockResolvedValue({ link: null, allowsServiceLink: false });
    meetings.allowsLegacyLinkForStaff.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(service.sessionSummaries(scope, [session])).resolves.toEqual([
      expect.objectContaining({ bookingId: "booking", meetingLink: legacy }),
    ]);
    await expect(service.sessionSummaries(scope, [session])).resolves.toEqual([
      expect.objectContaining({ bookingId: "booking", meetingLink: null }),
    ]);
    expect(meetings.linkForGuest).not.toHaveBeenCalled();
  });

  it("shows the next programme session at the same time as the session list", async () => {
    const checkouts = mock<Deps[0]>();
    const repo = mock<Deps[1]>();
    const holds = mock<Deps[2]>();
    const now = new Date("2030-02-05T09:00:00Z");
    const service = new PaidCoachingMeetings(checkouts, repo, holds, mock<Deps[3]>(), {
      now: () => now,
    });
    const scope = { tenantId: "tenant", workspaceId: "workspace" };
    const checkout = mock<CoachingBookingCheckout>({
      bookingHoldId: "hold-1",
      clientPartyId: "client",
      prep: mock(),
      programme: mock({ sessionCount: 3 }),
    });
    repo.listEngagementSessions.mockResolvedValue([
      mock<CoachingSessionRecord>({
        sequenceNo: 1,
        bookingHoldId: null,
        status: "completed",
        startAt: new Date("2030-02-03T09:00:00Z"),
        endAt: new Date("2030-02-03T10:00:00Z"),
      }),
      mock<CoachingSessionRecord>({
        sequenceNo: 2,
        bookingHoldId: "hold-2",
        status: "scheduled",
        startAt: new Date("2030-02-10T09:00:00Z"),
        endAt: new Date("2030-02-10T10:00:00Z"),
      }),
    ]);
    // The booking includes a 15-minute buffer after the session.
    const reserved = {
      startAt: new Date("2030-02-10T09:00:00Z"),
      endAt: new Date("2030-02-10T10:15:00Z"),
    };
    holds.listAppointments.mockResolvedValue([
      mock({
        id: "hold-2",
        status: "CONFIRMED",
        ...reserved,
        booking: { id: "booking-2", status: "CONFIRMED", ...reserved },
      }),
    ]);
    checkouts.preparationForBooking.mockResolvedValue(null);
    const receipt = await service.forReceipt(
      scope,
      checkout,
      mock<CoachingEngagementRecord>({
        id: "engagement",
        paymentStatus: "captured",
        contractStatus: "signed",
        archivedAt: null,
      })
    );
    const time = { startAt: "2030-02-10T09:00:00.000Z", endAt: "2030-02-10T10:00:00.000Z" };
    expect(receipt.appointment).toEqual({ status: "CONFIRMED", ...time });
    expect(receipt.programme?.sessions).toEqual([
      expect.objectContaining({ sequenceNo: 1, status: "completed" }),
      { sequenceNo: 2, status: "scheduled", ...time },
    ]);
  });

  it("releases a link only after confirmation and preparation, in either setup order", async () => {
    const checkouts = mock<Deps[0]>();
    const repo = mock<Deps[1]>();
    const holds = mock<Deps[2]>();
    const meetings = mock<Deps[3]>();
    const clock = { now: () => new Date("2030-02-01T09:00:00Z") };
    const service = new PaidCoachingMeetings(checkouts, repo, holds, meetings, clock);
    const scope = { tenantId: "tenant", workspaceId: "workspace" };
    const checkout = mock<CoachingBookingCheckout>({
      bookingHoldId: "hold",
      prep: mock({ meetingUrl: undefined }),
      programme: undefined,
    });
    const engagement = mock<CoachingEngagementRecord>({
      id: "engagement",
      paymentStatus: "captured",
      contractStatus: "pending",
      archivedAt: null,
    });
    const session = mock<NonNullable<Awaited<ReturnType<Deps[1]["findSessionById"]>>>>({
      engagementId: "engagement",
      prepSubmittedAt: null,
    });
    holds.listAppointments.mockResolvedValue([
      mock({
        status: "CONFIRMED",
        booking: {
          id: "booking",
          status: "CONFIRMED",
          startAt: new Date("2030-02-03T09:00:00Z"),
          endAt: new Date("2030-02-03T10:00:00Z"),
        },
      }),
    ]);
    checkouts.preparationForBooking.mockResolvedValue({
      engagementId: "engagement",
      sessionId: "session",
    });
    repo.findSessionById.mockResolvedValue(session);
    const link = {
      provider: "manual",
      joinUrl: "https://video.example.test/room",
      version: "version",
    } as const;
    meetings.linkForGuest.mockResolvedValue({ link, allowsServiceLink: false });
    await expect(service.forReceipt(scope, checkout, engagement)).resolves.toMatchObject({
      meeting: { status: "unavailable" },
    });
    engagement.contractStatus = "signed";
    await expect(service.forReceipt(scope, checkout, engagement)).resolves.toMatchObject({
      meeting: { status: "waiting_for_preparation" },
    });
    expect(meetings.linkForGuest).not.toHaveBeenCalled();
    session.prepSubmittedAt = clock.now();
    meetings.linkForGuest.mockResolvedValueOnce({ link: null, allowsServiceLink: true });
    await expect(service.forReceipt(scope, checkout, engagement)).resolves.toMatchObject({
      meeting: { status: "waiting_for_link" },
    });
    await expect(service.forReceipt(scope, checkout, engagement)).resolves.toMatchObject({
      meeting: { status: "ready", provider: "manual", joinUrl: link.joinUrl },
    });
    holds.listAppointments.mockResolvedValue([]);
    await expect(service.forReceipt(scope, checkout, engagement)).resolves.toMatchObject({
      meeting: { status: "unavailable" },
    });
  });
});
