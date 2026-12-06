import { describe, expect, it, vi } from "vitest";
import type { ExtKvPort, PrismaService } from "@corely/data";
import { GetCoachingClientHistoryUseCase } from "../../application/use-cases/get-coaching-client-history.usecase";
import { PrismaCoachingClientHistoryAdapter } from "./prisma-coaching-client-history.adapter";

vi.mock("../../../booking/public", () => ({ CoachingBookingHolds: class {} }));

const now = new Date("2026-12-01T10:00:00Z");
const context = {
  tenantId: "tenant",
  workspaceId: "workspace",
  userId: "coach",
  correlationId: "test",
};
const next = {
  id: "session-new",
  startAt: new Date("2026-12-04T10:00:00Z"),
  endAt: new Date("2026-12-04T11:00:00Z"),
  status: "scheduled",
  engagement: {
    id: "engagement-new",
    locale: "en",
    status: "pending_signature",
    paymentStatus: "captured",
    offer: { titleJson: { en: "Strategy session" }, localeDefault: "en" },
    invoiceId: "invoice",
    timeline: [{ metadataJson: { requestId: "sign-request" } }],
  },
};

function setup() {
  const findFirst = vi.fn();
  const findMany = vi.fn();
  const prisma = { coachingSession: { findFirst, findMany } } as unknown as PrismaService;
  const getByEngagement = vi.fn().mockResolvedValue(null);
  const get = vi.fn().mockResolvedValue(null);
  const history = new GetCoachingClientHistoryUseCase(
    new PrismaCoachingClientHistoryAdapter(
      prisma,
      { getByEngagement } as unknown as ConstructorParameters<
        typeof PrismaCoachingClientHistoryAdapter
      >[1],
      { get } as unknown as ConstructorParameters<typeof PrismaCoachingClientHistoryAdapter>[2],
      { get: vi.fn().mockResolvedValue(null) } as unknown as ExtKvPort
    ),
    { now: () => now }
  );
  return { history, findFirst, findMany, getByEngagement, get };
}

describe("coaching client history", () => {
  it("uses the signed-in coach and workspace for both appointment queries", async () => {
    const { history, findFirst, findMany } = setup();
    findFirst.mockResolvedValue(next);
    findMany.mockResolvedValue([{ ...next, id: "session-past", status: "completed" }, next]);
    const result = await history.execute("party", 2, context);

    const scope = {
      tenantId: "tenant",
      workspaceId: "workspace",
      engagement: {
        tenantId: "tenant",
        workspaceId: "workspace",
        coachUserId: "coach",
        clientPartyId: "party",
        archivedAt: null,
      },
    };
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { ...scope, startAt: { gte: now }, status: "scheduled" } })
    );
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: scope, skip: 20, take: 21 })
    );
    expect(result).toMatchObject({
      value: {
        nextAppointment: {
          sessionId: "session-new",
          status: "awaiting_signature",
          signRequestId: "sign-request",
        },
        appointments: [
          { sessionId: "session-past", status: "completed" },
          { sessionId: "session-new" },
        ],
      },
    });
  });

  it("uses canonical Booking status, booking ID, and the checkout signature deadline", async () => {
    const { history, findFirst, findMany, getByEngagement, get } = setup();
    findFirst.mockResolvedValue(next);
    findMany.mockResolvedValue([next]);
    getByEngagement.mockResolvedValue({
      bookingHoldId: "hold",
      signatureDeadline: "2026-12-03T10:00:00Z",
    });
    get.mockResolvedValue({ status: "CONFIRMED", confirmedBookingId: "booking" });
    const result = await history.execute("party", 1, context);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith({
      tenantId: "tenant",
      workspaceId: "workspace",
      holdId: "hold",
    });
    expect(result).toMatchObject({
      value: {
        nextAppointment: {
          status: "confirmed",
          bookingId: "booking",
          signatureDeadline: "2026-12-03T10:00:00Z",
        },
      },
    });
    get.mockResolvedValue({ status: "EXPIRED", confirmedBookingId: null });
    findFirst.mockReset().mockResolvedValueOnce(next).mockResolvedValueOnce(null);
    expect(await history.execute("party", 1, context)).toMatchObject({
      value: { nextAppointment: null, appointments: [{ status: "released" }] },
    });
  });

  it("finds the next appointment after a released Booking hold", async () => {
    const { history, findFirst, findMany, getByEngagement, get } = setup();
    const later = { ...next, id: "session-later", engagement: { ...next.engagement, id: "later" } };
    findFirst.mockResolvedValueOnce(next).mockResolvedValueOnce(later);
    findMany.mockResolvedValue([next, later]);
    getByEngagement.mockImplementation(async ({ engagementId }) =>
      engagementId === next.engagement.id
        ? { bookingHoldId: "released", signatureDeadline: "2026-12-03T10:00:00Z" }
        : null
    );
    get.mockResolvedValue({ status: "EXPIRED" });

    expect(await history.execute("party", 1, context)).toMatchObject({
      value: {
        nextAppointment: { sessionId: "session-later" },
        appointments: [{ sessionId: next.id, status: "released" }, { sessionId: later.id }],
      },
    });
    expect(findFirst.mock.calls[1][0].where.OR).toEqual([
      { startAt: { gt: next.startAt } },
      { startAt: next.startAt, id: { gt: next.id } },
    ]);
  });

  it("returns an empty result without exposing another coach's appointments", async () => {
    const { history, findFirst, findMany } = setup();
    findFirst.mockResolvedValue(null);
    findMany.mockResolvedValue([]);
    const result = await history.execute("party", 1, { ...context, userId: "other-coach" });
    expect(result).toMatchObject({ value: { nextAppointment: null, appointments: [] } });
  });

  it("does not query without a trusted workspace and actor", async () => {
    const { history, findFirst, findMany } = setup();
    const result = await history.execute("party", 1, { ...context, userId: undefined });
    expect(result).toMatchObject({ error: expect.anything() });
    expect(findFirst).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
  });
});
