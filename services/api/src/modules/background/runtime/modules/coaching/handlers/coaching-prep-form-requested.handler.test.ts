import { describe, expect, it, vi } from "vitest";
import { FixedClock } from "@corely/kernel";
import { PrepFormDispatchService } from "../services/prep-form-dispatch.service";

vi.mock("../../../../../coaching-engagements/public", async () => ({
  PaidCoachingPrepAccess: class {},
  ...(await import("../../../../../coaching-engagements/application/coaching-session-times")),
  ...(await import("../../../../../coaching-engagements/application/paid-coaching-deadline")),
}));

describe("PrepFormDispatchService", () => {
  it("is retry-safe once a prep request has already been recorded", async () => {
    const now = new Date("2026-03-20T10:00:00.000Z");
    const timeline: Array<Record<string, unknown>> = [];
    const session = {
      id: "session-1",
      workspaceId: "ws-1",
      startAt: new Date("2026-03-20T12:00:00.000Z"),
      status: "scheduled",
      prepAccessToken: null,
      prepAccessTokenHash: null,
      prepRequestedAt: null,
      prepSubmittedAt: null,
      updatedAt: now,
      engagement: {
        id: "eng-1",
        status: "prep_pending",
        paymentStatus: "captured",
        contractStatus: "signed",
        clientPartyId: "party-client-1",
        offer: {
          prepFormTemplate: {
            title: { en: "Prep form" },
            questions: [],
          },
          prepFormSendHoursBeforeSession: 3,
          paymentRequired: true,
          contractRequired: true,
        },
      },
    };
    const repo = {
      findSessionById: async () => session,
      updateSession: async (next: typeof session) => {
        session.prepAccessToken = next.prepAccessToken;
        session.prepAccessTokenHash = next.prepAccessTokenHash;
        session.prepRequestedAt = next.prepRequestedAt;
        session.updatedAt = next.updatedAt;
        return next;
      },
      createTimelineEntry: async (entry: Record<string, unknown>) => {
        timeline.push(entry);
        return entry;
      },
    };
    const customerQuery = {
      getCustomerBillingSnapshot: async () => ({
        customerPartyId: "party-client-1",
        email: "client@example.com",
      }),
    };
    const emailCalls: Array<Record<string, unknown>> = [];
    const emailSender = {
      sendEmail: async (message: Record<string, unknown>) => {
        emailCalls.push(message);
      },
    };

    const service = new PrepFormDispatchService(
      repo as any,
      customerQuery as any,
      emailSender as any,
      { newId: () => "timeline-1" } as any,
      new FixedClock(now),
      { API_BASE_URL: "https://api.example.com" } as any,
      { resolve: async () => ({ kind: "legacy" }) } as unknown as ConstructorParameters<
        typeof PrepFormDispatchService
      >[6],
      {} as ConstructorParameters<typeof PrepFormDispatchService>[7],
      { enqueue: vi.fn() }
    );

    await service.dispatchIfDue({
      tenantId: "tenant-1",
      workspaceId: "ws-1",
      sessionId: "session-1",
      now,
    });
    await service.dispatchIfDue({
      tenantId: "tenant-1",
      workspaceId: "ws-1",
      sessionId: "session-1",
      now,
    });

    expect(session.prepRequestedAt).toEqual(now);
    expect(session.prepAccessToken).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    expect(session.prepAccessTokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(emailCalls).toHaveLength(1);
    expect(timeline).toHaveLength(1);
    expect(emailCalls[0]).toEqual(
      expect.objectContaining({
        tenantId: "tenant-1",
        subject: "Complete your pre-coaching form",
        idempotencyKey: "coaching-prep-request:session-1",
      })
    );
  });

  it("waits for confirmation and for the lead window, then retries with the same token", async () => {
    const now = new Date("2026-03-20T10:00:00.000Z");
    const startAt = new Date("2026-03-20T12:00:00.000Z");
    const scope = { tenantId: "tenant-1", workspaceId: "ws-1", sessionId: "session-1" };
    const session = {
      id: scope.sessionId,
      startAt,
      endAt: new Date("2026-03-20T13:00:00.000Z"),
      status: "scheduled",
      prepRequestedAt: null as Date | null,
      engagement: {
        id: "engagement-1",
        paymentStatus: "captured",
        contractStatus: "signed",
        offer: {
          prepFormTemplate: {},
          prepFormSendHoursBeforeSession: 1,
          paymentRequired: true,
          contractRequired: true,
        },
      },
    };
    const duration = { startAt, endAt: new Date("2026-03-20T13:00:00.000Z") };
    const laterBooking = {
      startAt: new Date("2026-03-20T14:00:00.000Z"),
      endAt: new Date("2026-03-20T15:00:00.000Z"),
    };
    const outbox = { enqueue: vi.fn() };
    const resolve = vi.fn().mockResolvedValue({
      kind: "confirmed",
      appointment: { booking: duration, hold: duration },
      clientEmail: "client@example.test",
      config: {
        emailSubject: "Preparation",
        emailBody: "Questions <for> you.",
        hoursBeforeSession: 1,
      },
    });
    const repo = {
      findSessionById: vi.fn().mockResolvedValue(session),
      findLatestPaymentByEngagement: vi
        .fn()
        .mockResolvedValue({ status: "captured", amountCents: 9000, refundedAmountCents: 0 }),
      reservePrepToken: vi.fn().mockResolvedValue("stable-token"),
      markPrepRequested: vi.fn().mockImplementation((_scope: unknown, date: Date) => {
        session.prepRequestedAt = date;
        return true;
      }),
      createTimelineEntry: vi.fn(),
    };
    const sendEmail = vi
      .fn()
      .mockRejectedValueOnce(new Error("Temporary provider failure"))
      .mockResolvedValue({});
    const service = new PrepFormDispatchService(
      repo as unknown as ConstructorParameters<typeof PrepFormDispatchService>[0],
      {} as ConstructorParameters<typeof PrepFormDispatchService>[1],
      { sendEmail },
      { newId: () => "timeline" },
      new FixedClock(now),
      { WEB_BASE_URL: "https://app.example.test" } as ConstructorParameters<
        typeof PrepFormDispatchService
      >[5],
      { resolve } as unknown as ConstructorParameters<typeof PrepFormDispatchService>[6],
      { withinTransaction: (run: (tx: object) => unknown) => run({}) } as ConstructorParameters<
        typeof PrepFormDispatchService
      >[7],
      outbox
    );
    expect(await service.dispatchIfDue(scope)).toBe("not_due");
    resolve.mockResolvedValueOnce({
      ...(await resolve()),
      appointment: { booking: laterBooking, hold: duration },
    });
    expect(await service.dispatchScheduled(scope)).toBe("not_due");
    expect(outbox.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        availableAt: new Date("2026-03-20T13:00:00.000Z"),
        dispatch: "outbox-only",
      }),
      undefined
    );
    expect(sendEmail).not.toHaveBeenCalled();
    const due = { ...scope, now: new Date("2026-03-20T11:30:00.000Z") };
    resolve.mockResolvedValueOnce({ kind: "unavailable" });
    expect(await service.dispatchIfDue(due)).toBe("skipped");
    expect(sendEmail).not.toHaveBeenCalled();

    repo.findLatestPaymentByEngagement.mockResolvedValueOnce({
      status: "refunded",
      amountCents: 9000,
      refundedAmountCents: 9000,
    });
    expect(await service.dispatchIfDue(due)).toBe("skipped");
    expect(sendEmail).not.toHaveBeenCalled();

    await expect(service.dispatchIfDue(due)).rejects.toThrow("Temporary provider failure");
    expect(session.prepRequestedAt).toBeNull();
    expect(await service.dispatchIfDue(due)).toBe("sent");
    expect(await service.dispatchIfDue(due)).toBe("skipped");
    expect(sendEmail.mock.calls[0]).toEqual(sendEmail.mock.calls[1]);
    expect(sendEmail.mock.calls[0][0]).toMatchObject({
      subject: "Preparation",
      html: '<h2>Preparation</h2><p>Questions &lt;for&gt; you.</p><p><a href="https://app.example.test/coaching/prep/session-1#stable-token">Open preparation form</a></p>',
      idempotencyKey: "coaching-prep-request:session-1",
    });
    expect(repo.createTimelineEntry).toHaveBeenCalledTimes(1);
  });
});
