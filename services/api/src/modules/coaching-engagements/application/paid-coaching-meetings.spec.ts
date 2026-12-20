import { describe, expect, it } from "vitest";
import { mock } from "vitest-mock-extended";
import type { CoachingEngagementRecord } from "../domain/coaching.types";
import type { CoachingBookingCheckout } from "../infrastructure/persist/coaching-booking-checkout.store";
import { PaidCoachingMeetings } from "./paid-coaching-meetings";

type Deps = ConstructorParameters<typeof PaidCoachingMeetings>;

describe("private coaching appointment meeting", () => {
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
