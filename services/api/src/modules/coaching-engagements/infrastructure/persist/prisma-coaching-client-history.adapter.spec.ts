import { describe, expect, it, vi } from "vitest";
import type { ExtKvPort, PrismaService } from "@corely/data";
import { GetCoachingClientHistoryUseCase } from "../../application/use-cases/get-coaching-client-history.usecase";
import { PrismaCoachingClientHistoryAdapter } from "./prisma-coaching-client-history.adapter";

vi.mock("../../../booking/public", () => ({ CoachingBookingHolds: class {} }));

const now = new Date("2026-12-11T10:00:00Z");
const context = {
  tenantId: "tenant",
  workspaceId: "workspace",
  userId: "coach",
  correlationId: "test",
};
const next = {
  id: "session-new",
  startAt: new Date("2026-12-10T10:15:00Z"),
  endAt: new Date("2026-12-10T11:00:00Z"),
  status: "scheduled",
  engagement: {
    id: "engagement-new",
    locale: "en",
    status: "pending_signature",
    paymentStatus: "captured",
    offer: { titleJson: { en: "Strategy session" }, localeDefault: "en" },
    invoiceId: "invoice",
    payments: [],
    timeline: [{ metadataJson: { requestId: "sign-request" } }],
  },
};
const checkout = { bookingHoldId: "hold", signatureDeadline: "2026-12-09T10:00:00Z" };
const hold = {
  id: "hold",
  status: "CONFIRMED",
  confirmedBookingId: "booking",
  startAt: new Date("2026-12-10T10:00:00Z"),
  endAt: new Date("2026-12-10T11:10:00Z"),
  booking: {
    id: "booking",
    status: "CONFIRMED",
    startAt: new Date("2026-12-12T10:00:00Z"),
    endAt: new Date("2026-12-12T11:10:00Z"),
  },
};
function laterSession(hour: number, minute = 0) {
  return {
    ...next,
    id: `session-${hour}:${minute}`,
    startAt: new Date(Date.UTC(2026, 11, 12, hour, minute)),
    endAt: new Date(Date.UTC(2026, 11, 12, hour + 1, minute)),
    engagement: { ...next.engagement, id: `engagement-${hour}:${minute}` },
  };
}

function setup() {
  const findMany = vi.fn().mockResolvedValue([]);
  const prisma = { coachingSession: { findMany } } as unknown as PrismaService;
  const getByEngagements = vi.fn().mockResolvedValue(new Map());
  const listAppointments = vi.fn().mockResolvedValue([]);
  const getNotes = vi.fn().mockResolvedValue(null);
  const history = new GetCoachingClientHistoryUseCase(
    new PrismaCoachingClientHistoryAdapter(
      prisma,
      { getByEngagements } as unknown as ConstructorParameters<
        typeof PrismaCoachingClientHistoryAdapter
      >[1],
      { listAppointments } as unknown as ConstructorParameters<
        typeof PrismaCoachingClientHistoryAdapter
      >[2],
      { get: getNotes } as unknown as ExtKvPort
    ),
    { now: () => now }
  );
  return { history, findMany, getByEngagements, listAppointments, getNotes };
}

describe("coaching client history", () => {
  it("uses the signed-in coach and workspace for the appointment query and scopes private note reads", async () => {
    const { history, findMany, getByEngagements, getNotes } = setup();
    findMany.mockResolvedValue([
      { ...next, id: "session-past", status: "completed" },
      laterSession(11),
    ]);
    getNotes.mockResolvedValue({ value: "private coach note" });
    const result = await history.execute("party", 1, context);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: "tenant",
          workspaceId: "workspace",
          engagement: {
            tenantId: "tenant",
            workspaceId: "workspace",
            coachUserId: "coach",
            clientPartyId: "party",
            archivedAt: null,
          },
        },
      })
    );
    expect(getByEngagements).toHaveBeenCalledWith(
      { tenantId: "tenant", workspaceId: "workspace" },
      ["engagement-new", "engagement-11:0"]
    );
    expect(getNotes).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      value: {
        nextAppointment: { sessionId: "session-11:0" },
        appointments: [
          { sessionId: "session-11:0", privateNote: null },
          { sessionId: "session-past", status: "completed", privateNote: "private coach note" },
        ],
      },
    });
  });

  it("excludes a cancelled Booking from upcoming while preserving its historical source link", async () => {
    const { history, findMany, getByEngagements, listAppointments } = setup();
    findMany.mockResolvedValue([next, laterSession(11)]);
    getByEngagements.mockResolvedValue(new Map([[next.engagement.id, checkout]]));
    listAppointments.mockResolvedValue([
      { ...hold, booking: { ...hold.booking, status: "CANCELLED" } },
    ]);
    const result = await history.execute("party", 1, context);
    expect(listAppointments).toHaveBeenCalledWith({
      tenantId: "tenant",
      workspaceId: "workspace",
      clientPartyId: "party",
      holdIds: ["hold"],
    });
    expect(result).toMatchObject({
      value: {
        nextAppointment: { sessionId: "session-11:0" },
        appointments: [
          { sessionId: "session-11:0" },
          { sessionId: next.id, status: "released", bookingId: "booking" },
        ],
      },
    });
  });

  it("orders and paginates by canonical rescheduled time, preserving the original session buffers", async () => {
    const { history, findMany, getByEngagements, listAppointments } = setup();
    findMany.mockResolvedValue([
      next,
      ...Array.from({ length: 20 }, (_, minute) => laterSession(11, minute)),
    ]);
    getByEngagements.mockResolvedValue(new Map([[next.engagement.id, { ...checkout, prep: {} }]]));
    listAppointments.mockResolvedValue([hold]);
    const result = await history.execute("party", 2, context);
    expect(result).toMatchObject({
      value: {
        nextAppointment: {
          sessionId: next.id,
          status: "preparation_due",
          startAt: "2026-12-12T10:15:00.000Z",
          endAt: "2026-12-12T11:00:00.000Z",
          bookingId: "booking",
        },
        appointments: [{ sessionId: next.id, startAt: "2026-12-12T10:15:00.000Z" }],
        hasNextPage: false,
      },
    });
  });

  it.each(["CONFIRMED", "CANCELLED"] as const)(
    "keeps completed sessions at their recorded time after a %s Booking change",
    async (status) => {
      const { history, findMany, getByEngagements, listAppointments } = setup();
      findMany.mockResolvedValue([{ ...next, status: "completed" }]);
      getByEngagements.mockResolvedValue(new Map([[next.engagement.id, checkout]]));
      listAppointments.mockResolvedValue([{ ...hold, booking: { ...hold.booking, status } }]);
      expect(await history.execute("party", 1, context)).toMatchObject({
        value: {
          nextAppointment: null,
          appointments: [
            {
              status: "completed",
              startAt: next.startAt.toISOString(),
              endAt: next.endAt.toISOString(),
            },
          ],
        },
      });
    }
  );

  it("shows a full refund on a still-confirmed appointment independently of engagement state", async () => {
    const { history, findMany, getByEngagements, listAppointments } = setup();
    const payment = {
      tenantId: "tenant",
      workspaceId: "workspace",
      sessionId: next.id,
      amountCents: 15000,
      refundedAmountCents: 15000,
    };
    findMany.mockResolvedValue([
      { ...next, engagement: { ...next.engagement, payments: [payment] } },
    ]);
    getByEngagements.mockResolvedValue(new Map([[next.engagement.id, checkout]]));
    listAppointments.mockResolvedValue([hold]);
    expect(await history.execute("party", 1, context)).toMatchObject({
      value: { nextAppointment: { status: "confirmed", paymentStatus: "refunded" } },
    });
    payment.refundedAmountCents = 100;
    expect(await history.execute("party", 1, context)).toMatchObject({
      value: { nextAppointment: { status: "confirmed", paymentStatus: "captured" } },
    });
  });

  it("keeps empty or unauthorized lookups free of client information", async () => {
    const { history, findMany, getNotes } = setup();
    expect(await history.execute("party", 1, { ...context, userId: undefined })).toMatchObject({
      error: expect.anything(),
    });
    expect(findMany).not.toHaveBeenCalled();
    expect(await history.execute("party", 1, { ...context, userId: "other-coach" })).toMatchObject({
      value: { nextAppointment: null, appointments: [] },
    });
    expect(getNotes).not.toHaveBeenCalled();
  });
});
