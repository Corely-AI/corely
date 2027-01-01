import { describe, expect, it, vi } from "vitest";
import { type TransactionContext } from "@corely/kernel";
import { CompleteCoachingSessionUseCase } from "./complete-coaching-session.usecase";
import { SubmitCoachingPrepFormUseCase } from "./submit-coaching-prep-form.usecase";
import { SubmitCoachingDebriefUseCase } from "./submit-coaching-debrief.usecase";
import type { CoachingSessionRecord } from "../../domain/coaching.types";
import type { CoachingArtifactService } from "../../infrastructure/documents/coaching-artifact.service";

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
    endAt: new Date("2026-12-06T09:45:00.000Z"),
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
    lockInvoiceIssuance: vi.fn(),
    listEngagementSessions: vi.fn().mockResolvedValue([session]),
    lockSession: vi.fn(),
    findSessionById: vi.fn().mockResolvedValue(session),
    findSessionByDebriefTokenHash: vi.fn().mockResolvedValue(session),
    findSessionByPrepTokenHash: vi.fn().mockResolvedValue(session),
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
    bookings: { lockConfirmedAppointment: vi.fn().mockResolvedValue(null) },
    outbox,
    clock: { now: () => now },
    idGenerator: { newId: () => "event" },
    audit: { log: vi.fn() },
    logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    uow: {
      withinTransaction: vi.fn(<T>(run: (transaction: TransactionContext) => Promise<T>) =>
        run(tx)
      ),
    },
  };
  const persist = vi.fn();
  const withStagedPdfArtifact = vi.fn<CoachingArtifactService["withStagedPdfArtifact"]>(
    async (_input, submit) => {
      expect(deps.uow.withinTransaction).not.toHaveBeenCalled();
      return submit({ documentId: "document", persist });
    }
  );
  return { session, deps, privateStorage, outbox, withStagedPdfArtifact, persist };
}

describe("coaching session and debrief", () => {
  it("locks the session, records the coach note once, and freezes one delivery deadline", async () => {
    const { session, deps, privateStorage, outbox } = setup();
    const useCase = new CompleteCoachingSessionUseCase(
      deps as unknown as ConstructorParameters<typeof CompleteCoachingSessionUseCase>[0]
    );
    deps.checkouts.getByEngagement.mockResolvedValue({
      bookingHoldId: "hold",
      debrief: { delayMinutes: 45 },
    });
    deps.bookings.lockConfirmedAppointment.mockResolvedValue({ hold: session, booking: session });
    const input = { sessionId: "session", notes: "private" };
    await useCase.execute(input, ctx);
    await useCase.execute({ ...input, notes: "another note" }, ctx);
    expect(deps.repo.lockSession).toHaveBeenCalledWith("tenant", "session", tx);
    expect(privateStorage.set).toHaveBeenCalledTimes(1);
    expect(privateStorage.set).toHaveBeenCalledWith(
      expect.objectContaining({ value: "private" }),
      tx
    );
    expect(outbox.enqueue).toHaveBeenCalledTimes(2);
    expect(outbox.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "coaching.debrief.requested",
        availableAt: new Date("2026-12-06T09:45:00.000Z"),
        dispatch: "outbox-only",
      }),
      tx
    );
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

  it("rejects checkout-linked completion after cancellation or before a rescheduled start", async () => {
    const { session, deps, privateStorage, outbox } = setup();
    const useCase = new CompleteCoachingSessionUseCase(
      deps as unknown as ConstructorParameters<typeof CompleteCoachingSessionUseCase>[0]
    );
    deps.checkouts.getByEngagement.mockResolvedValue({ bookingHoldId: "hold" });
    const input = { sessionId: "session", notes: "private" };
    expect((await useCase.execute(input, ctx)).ok).toBe(false);
    deps.bookings.lockConfirmedAppointment.mockResolvedValue({
      hold: session,
      booking: {
        startAt: new Date("2026-12-07T09:00:00.000Z"),
        endAt: new Date("2026-12-07T09:45:00.000Z"),
      },
    });
    expect((await useCase.execute(input, ctx)).ok).toBe(false);
    expect(deps.bookings.lockConfirmedAppointment).toHaveBeenCalledWith(
      { tenantId: "tenant", workspaceId: "workspace", holdId: "hold" },
      tx
    );
    expect(privateStorage.set).not.toHaveBeenCalled();
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "uses the current booking and rechecks the clock after staging, when the session has started: %s",
    async (startsDuringUpload) => {
      const { session, deps, persist } = setup();
      const rescheduled = {
        startAt: new Date("2026-12-06T10:00:00Z"),
        endAt: new Date("2026-12-06T10:45:00Z"),
      };
      let time = new Date("2026-12-06T09:30:00Z");
      const artifactService = {
        withStagedPdfArtifact: vi.fn<CoachingArtifactService["withStagedPdfArtifact"]>(
          async (_input, submit) => {
            if (startsDuringUpload) {
              time = rescheduled.startAt;
            }
            return submit({ documentId: "prep-document", persist });
          }
        ),
      };
      const prepAccess = {
        lock: vi.fn(),
        resolve: vi.fn().mockResolvedValue({
          kind: "confirmed",
          appointment: { hold: session, booking: rescheduled },
          config: { template: { questions: [] } },
        }),
      };
      const useCase = new SubmitCoachingPrepFormUseCase({
        ...deps,
        prepAccess,
        artifactService,
        clock: { now: () => time },
      } as unknown as ConstructorParameters<typeof SubmitCoachingPrepFormUseCase>[0]);
      const result = await useCase.execute(
        { sessionId: session.id, token: "token", answers: {} },
        ctx
      );
      expect(artifactService.withStagedPdfArtifact).toHaveBeenCalledOnce();
      expect(result.ok).toBe(!startsDuringUpload);
      expect(persist).toHaveBeenCalledTimes(startsDuringUpload ? 0 : 1);
      expect(deps.repo.updateSession).toHaveBeenCalledTimes(startsDuringUpload ? 0 : 1);
    }
  );

  it("keeps the effective interval when a rescheduled session is completed", async () => {
    const { session, deps } = setup();
    const times = {
      startAt: new Date("2026-12-05T10:00:00Z"),
      endAt: new Date("2026-12-05T10:45:00Z"),
    };
    deps.checkouts.getByEngagement.mockResolvedValue({ bookingHoldId: "hold" });
    deps.bookings.lockConfirmedAppointment.mockResolvedValue({ hold: session, booking: times });
    const useCase = new CompleteCoachingSessionUseCase(
      deps as unknown as ConstructorParameters<typeof CompleteCoachingSessionUseCase>[0]
    );
    await expect(useCase.execute({ sessionId: session.id }, ctx)).resolves.toMatchObject({
      ok: true,
    });
    expect(deps.repo.updateSession).toHaveBeenCalledWith(
      expect.objectContaining({ ...times, status: "completed" }),
      tx
    );
  });

  it("keeps a programme open until its last session and last debrief", async () => {
    const { session, deps, privateStorage, withStagedPdfArtifact } = setup();
    const programme = { sessionCount: 2 };
    deps.checkouts.getByEngagement.mockResolvedValue({ bookingHoldId: "hold", programme });
    deps.bookings.lockConfirmedAppointment.mockResolvedValue({ hold: session, booking: session });
    const other = { id: "other", status: "scheduled", debriefSubmittedAt: null as Date | null };
    deps.repo.listEngagementSessions.mockResolvedValue([session, other]);
    const complete = new CompleteCoachingSessionUseCase(
      deps as unknown as ConstructorParameters<typeof CompleteCoachingSessionUseCase>[0]
    );
    const submit = new SubmitCoachingDebriefUseCase({
      ...deps,
      artifactService: { withStagedPdfArtifact },
    } as unknown as ConstructorParameters<typeof SubmitCoachingDebriefUseCase>[0]);
    const lastStatus = () => deps.repo.updateEngagement.mock.lastCall?.[0].status;

    session.bookingHoldId = "own-hold";
    expect((await complete.execute({ sessionId: session.id }, ctx)).ok).toBe(true);
    expect(deps.bookings.lockConfirmedAppointment.mock.lastCall?.[0]).toMatchObject({
      holdId: "own-hold",
    });
    expect(lastStatus()).toBe("confirmed");

    session.status = "completed";
    const input = {
      sessionId: session.id,
      token: "token",
      answers: { reflection: "Übung macht…" },
    };
    deps.uow.withinTransaction.mockClear();
    expect((await submit.execute(input, ctx)).ok).toBe(true);
    expect(lastStatus()).toBe("confirmed");
    expect(privateStorage.set).toHaveBeenCalledWith(
      expect.objectContaining({
        key: "debrief-answers",
        value: [{ question: "Reflection", answer: "Übung macht…" }],
      }),
      tx
    );

    session.debriefSubmittedAt = null;
    other.status = "completed";
    other.debriefSubmittedAt = now;
    deps.uow.withinTransaction.mockClear();
    expect((await submit.execute(input, ctx)).ok).toBe(true);
    expect(lastStatus()).toBe("completed");
  });

  it("completes a programme whose earlier session is marked last", async () => {
    const { session, deps, withStagedPdfArtifact } = setup();
    deps.checkouts.getByEngagement.mockResolvedValue({
      bookingHoldId: "hold",
      programme: { sessionCount: 2 },
    });
    // The session held last was already marked complete. Its debrief is still open.
    const last = {
      id: "last",
      status: "completed",
      startAt: new Date("2026-12-06T08:00:00.000Z"),
      completedAt: new Date("2026-12-06T08:50:00.000Z"),
      debriefSubmittedAt: null as Date | null,
    };
    session.startAt = new Date("2026-11-29T08:00:00.000Z");
    session.endAt = new Date("2026-11-29T08:45:00.000Z");
    deps.bookings.lockConfirmedAppointment.mockResolvedValue({
      hold: { ...session },
      booking: { ...session },
    });
    deps.repo.listEngagementSessions.mockResolvedValue([{ ...session }, last]);
    const complete = new CompleteCoachingSessionUseCase(
      deps as unknown as ConstructorParameters<typeof CompleteCoachingSessionUseCase>[0]
    );
    const status = () => deps.repo.updateEngagement.mock.lastCall?.[0].status;

    expect((await complete.execute({ sessionId: session.id }, ctx)).ok).toBe(true);
    expect(status()).toBe("debrief_pending");

    // The client skips the earlier debrief and answers the one of the session held last.
    const marked = { ...session };
    deps.repo.listEngagementSessions.mockResolvedValue([marked, last]);
    deps.repo.findSessionByDebriefTokenHash.mockResolvedValue({ ...session, ...last });
    const submit = new SubmitCoachingDebriefUseCase({
      ...deps,
      artifactService: { withStagedPdfArtifact },
    } as unknown as ConstructorParameters<typeof SubmitCoachingDebriefUseCase>[0]);
    deps.uow.withinTransaction.mockClear();
    const input = { sessionId: last.id, token: "token", answers: { reflection: "Done" } };
    expect((await submit.execute(input, ctx)).ok).toBe(true);
    expect(status()).toBe("completed");

    // The same result when that debrief was submitted before the earlier session is marked.
    session.status = "scheduled";
    session.engagement.status = "confirmed";
    last.debriefSubmittedAt = now;
    deps.repo.findSessionById.mockResolvedValue(session);
    deps.repo.listEngagementSessions.mockResolvedValue([{ ...session }, last]);
    expect((await complete.execute({ sessionId: session.id }, ctx)).ok).toBe(true);
    expect(status()).toBe("completed");
  });

  it("validates the questionnaire and accepts one final submission", async () => {
    const { session, deps, withStagedPdfArtifact, persist, outbox } = setup();
    session.status = "completed";
    const useCase = new SubmitCoachingDebriefUseCase({
      ...deps,
      artifactService: { withStagedPdfArtifact },
    } as unknown as ConstructorParameters<typeof SubmitCoachingDebriefUseCase>[0]);
    const input = { sessionId: "session", token: "token", answers: { reflection: "Practice" } };
    expect((await useCase.execute({ ...input, answers: { unexpected: "Discard" } }, ctx)).ok).toBe(
      false
    );
    expect((await useCase.execute(input, ctx)).ok).toBe(true);
    expect((await useCase.execute({ ...input, answers: { reflection: "Retry" } }, ctx)).ok).toBe(
      true
    );
    expect(withStagedPdfArtifact).toHaveBeenCalledTimes(1);
    expect(persist).toHaveBeenCalledTimes(1);
    expect(persist).toHaveBeenCalledWith(tx);
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
  });
});
