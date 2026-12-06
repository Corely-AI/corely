import { describe, expect, it, vi } from "vitest";
import { COACHING_EVENTS } from "@corely/contracts";
import { CoachingSessionCompletedHandler } from "./coaching-session-completed.handler";
import type { PrismaCoachingEngagementRepositoryAdapter } from "../../../../../coaching-engagements/infrastructure/persist/prisma-coaching-engagement-repository.adapter";

const event = {
  id: "event",
  tenantId: "tenant",
  eventType: COACHING_EVENTS.SESSION_COMPLETED,
  payload: {
    workspaceId: "workspace",
    engagementId: "engagement",
    sessionId: "session",
    completedAt: "2026-12-06T09:00:00.000Z",
    debriefDueAt: "2026-12-06T09:20:00.000Z",
  },
};

function setup(status: string) {
  const findSessionById = vi
    .fn()
    .mockResolvedValue({
      id: "session",
      status,
      engagement: { id: "engagement", offer: { debriefTemplate: {} } },
    });
  const enqueue = vi.fn();
  const handler = new CoachingSessionCompletedHandler(
    { findSessionById } as unknown as PrismaCoachingEngagementRepositoryAdapter,
    { enqueue }
  );
  return { handler, enqueue };
}

describe("CoachingSessionCompletedHandler", () => {
  it("schedules delivery for the deadline frozen at completion", async () => {
    const { handler, enqueue } = setup("completed");
    await handler.handle(event);
    expect(enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: COACHING_EVENTS.DEBRIEF_REQUESTED,
        availableAt: new Date("2026-12-06T09:20:00.000Z"),
      })
    );
  });

  it("skips a cancelled appointment", async () => {
    const { handler, enqueue } = setup("cancelled");
    await handler.handle(event);
    expect(enqueue).not.toHaveBeenCalled();
  });
});
