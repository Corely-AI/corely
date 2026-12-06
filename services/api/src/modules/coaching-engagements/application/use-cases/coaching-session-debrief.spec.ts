import { describe, expect, it, vi } from "vitest";
import { type TransactionContext } from "@corely/kernel";
import { CompleteCoachingSessionUseCase } from "./complete-coaching-session.usecase";
import { SubmitCoachingDebriefUseCase } from "./submit-coaching-debrief.usecase";
import type { CoachingSessionRecord } from "../../domain/coaching.types";

const now = new Date("2026-12-06T09:00:00.000Z");
const ctx = {
  tenantId: "tenant",
  workspaceId: "workspace",
  userId: "coach",
  correlationId: "correlation",
};
const tx = {} as TransactionContext;

function setup() {
  const session = {
    id: "session",
    status: "scheduled",
    workspaceId: "workspace",
    startAt: now,
    endAt: now,
    createdAt: now,
    updatedAt: now,
    engagement: {
      id: "engagement",
      coachUserId: "coach",
      status: "ready",
      createdAt: now,
      updatedAt: now,
      offer: {
        createdAt: now,
        updatedAt: now,
        debriefTemplate: {
          title: { en: "Debrief" },
          questions: [
            {
              key: "reflection",
              type: "long_text",
              required: true,
              options: [],
              label: { en: "Reflection" },
            },
          ],
        },
      },
    },
  } as unknown as CoachingSessionRecord;
  const repo = {
    lockSession: vi.fn(),
    findSessionById: vi.fn().mockResolvedValue(session),
    findSessionByDebriefTokenHash: vi.fn().mockResolvedValue(session),
    updateSession: vi.fn(),
    updateEngagement: vi.fn(),
    createTimelineEntry: vi.fn(),
  };
  const privateStorage = { set: vi.fn(), get: vi.fn(), delete: vi.fn() };
  const outbox = { enqueue: vi.fn() };
  const deps = {
    repo,
    privateStorage,
    checkouts: { getByEngagement: vi.fn().mockResolvedValue(null) },
    outbox,
    clock: { now: () => now },
    idGenerator: { newId: () => "event" },
    audit: { log: vi.fn() },
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    uow: {
      withinTransaction: <T>(run: (transaction: TransactionContext) => Promise<T>) => run(tx),
    },
  };
  const createPdfArtifact = vi.fn().mockResolvedValue({ documentId: "document" });
  return { session, deps, privateStorage, outbox, createPdfArtifact };
}

describe("coaching session and debrief", () => {
  it("locks the session, records the coach note once, and freezes one delivery deadline", async () => {
    const { deps, privateStorage, outbox } = setup();
    const useCase = new CompleteCoachingSessionUseCase(
      deps as unknown as ConstructorParameters<typeof CompleteCoachingSessionUseCase>[0]
    );
    deps.checkouts.getByEngagement.mockResolvedValue({ debrief: { delayMinutes: 45 } });
    const input = { sessionId: "session", notes: "private" };
    await useCase.execute(input, ctx);
    await useCase.execute({ ...input, notes: "another note" }, ctx);
    expect(deps.repo.lockSession).toHaveBeenCalledWith("tenant", "session", tx);
    expect(privateStorage.set).toHaveBeenCalledTimes(1);
    expect(privateStorage.set).toHaveBeenCalledWith(
      expect.objectContaining({ value: "private" }),
      tx
    );
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({ debriefDueAt: "2026-12-06T09:45:00.000Z" }),
      }),
      tx
    );
  });

  it("rejects another coach and a cancelled session", async () => {
    const { session, deps, outbox } = setup();
    const useCase = new CompleteCoachingSessionUseCase(
      deps as unknown as ConstructorParameters<typeof CompleteCoachingSessionUseCase>[0]
    );
    expect(
      (await useCase.execute({ sessionId: "session" }, { ...ctx, userId: "another" })).ok
    ).toBe(false);
    session.status = "cancelled";
    expect((await useCase.execute({ sessionId: "session" }, ctx)).ok).toBe(false);
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it("validates the questionnaire and accepts one final submission", async () => {
    const { session, deps, createPdfArtifact, outbox } = setup();
    session.status = "completed";
    const useCase = new SubmitCoachingDebriefUseCase({
      ...deps,
      artifactService: { createPdfArtifact },
    } as unknown as ConstructorParameters<typeof SubmitCoachingDebriefUseCase>[0]);
    const input = { sessionId: "session", token: "token", answers: { reflection: "Practice" } };
    expect((await useCase.execute({ ...input, answers: { unexpected: "Discard" } }, ctx)).ok).toBe(
      false
    );
    expect((await useCase.execute(input, ctx)).ok).toBe(true);
    expect((await useCase.execute({ ...input, answers: { reflection: "Retry" } }, ctx)).ok).toBe(
      true
    );
    expect(createPdfArtifact).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
  });
});
