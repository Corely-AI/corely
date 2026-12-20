import { COACHING_EVENTS } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import { describe, expect, it } from "vitest";
import { mock } from "vitest-mock-extended";
import { CoachingPrepFormSubmittedHandler } from "./coaching-prep-form-submitted.handler";

type Deps = ConstructorParameters<typeof CoachingPrepFormSubmittedHandler>;

const tx = mock<TransactionContext>();
const now = new Date("2026-12-06T09:00:00Z");
const config = {
  meetingUrl: "https://meet.example.test/session",
  emailSubject: "Preparation",
  emailBody: "Tell me about your goals.",
  template: { title: { en: "Preparation" }, questions: [] },
  hoursBeforeSession: 24,
};

describe("confirmed coaching preparation delivery", () => {
  it("persists one configured meeting URL before emailing the client", async () => {
    const repo = mock<Deps[0]>();
    const email = mock<Deps[2]>();
    const outbox = mock<Deps[3]>();
    const access = mock<Deps[7]>();
    const session = {
      id: "session",
      engagementId: "engagement",
      status: "scheduled",
      meetingLink: null,
      prepSubmittedAt: now,
      prepDocumentId: "document",
      engagement: {
        id: "engagement",
        paymentStatus: "captured",
        contractStatus: "signed",
      },
    } as NonNullable<Awaited<ReturnType<typeof repo.findSessionById>>>;
    repo.findSessionById.mockResolvedValue(session);
    access.resolve.mockResolvedValue({
      kind: "confirmed",
      appointment: mock({ booking: mock({ id: "booking" }) }),
      config,
      clientEmail: "client@example.test",
      coachUserId: "coach",
    });
    const meetings = mock<Deps[10]>();
    meetings.linkForGuest.mockResolvedValue({ link: null, allowsServiceLink: true });
    const handler = new CoachingPrepFormSubmittedHandler(
      repo,
      mock<Deps[1]>(),
      email,
      outbox,
      { newId: () => "timeline" },
      { now: () => now },
      mock<Deps[6]>(),
      access,
      mock<Deps[8]>(),
      { withinTransaction: (run) => run(tx) },
      meetings,
      mock()
    );

    const event = {
      id: "event",
      eventType: COACHING_EVENTS.PREP_FORM_SUBMITTED,
      tenantId: "tenant",
      payload: {
        workspaceId: "workspace",
        engagementId: "engagement",
        sessionId: "session",
        documentId: "document",
      },
    };
    email.sendEmail.mockImplementation(async (message) => {
      expect(repo.updateSession).toHaveBeenCalledWith(
        expect.objectContaining({ meetingLink: config.meetingUrl, meetingIssuedAt: now }),
        tx
      );
      expect(message.text).toContain(config.meetingUrl);
      expect(message.idempotencyKey).toBe("coaching-meeting:session");
    });

    await handler.handle(event);
    await handler.handle(event);

    expect(repo.lockSession).toHaveBeenCalledWith("tenant", "session", tx);
    expect(repo.updateSession).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
    expect(email.sendEmail).toHaveBeenCalledTimes(2);
  });
});
