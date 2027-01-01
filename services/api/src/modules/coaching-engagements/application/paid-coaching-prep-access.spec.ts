import { NotFoundException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { PaidCoachingPrepAccess } from "./paid-coaching-prep-access";
import { GetCoachingPrepFormUseCase } from "./use-cases/get-coaching-prep-form.usecase";
import { mock } from "vitest-mock-extended";

const scope = { tenantId: "tenant", workspaceId: "workspace", engagementId: "engagement" };
const config = {
  template: { title: { en: "Preparation" }, questions: [] },
  hoursBeforeSession: 24,
  emailSubject: "Preparation",
  emailBody: "Tell me about your goals.",
  meetingUrl: "https://meet.example.test/session",
};

function fixture() {
  const checkout = {
    bookingHoldId: "hold",
    clientEmail: "client@example.test",
    coachUserId: "coach",
    prep: config,
  };
  const getByEngagement = vi.fn().mockResolvedValue(checkout);
  const getConfirmedBooking = vi
    .fn()
    .mockResolvedValue({ id: "booking", startAt: new Date(), endAt: new Date() });
  const findSessionById = vi.fn().mockResolvedValue({
    prepDocumentId: "document",
    engagement: { clientPartyId: "client", coachUserId: "coach", archivedAt: null },
  });
  const createSignedDownloadAttachment = vi
    .fn()
    .mockResolvedValue({ path: "https://documents.example.test/document" });
  const service = new PaidCoachingPrepAccess(
    { getByEngagement },
    {
      getConfirmedBooking,
      get: vi.fn().mockResolvedValue({ confirmedBookingId: "booking" }),
      lockConfirmedAppointment: vi.fn(),
    },
    { findSessionById, lockInvoiceIssuance: vi.fn() },
    { createSignedDownloadAttachment }
  );
  return {
    service,
    getByEngagement,
    getConfirmedBooking,
    findSessionById,
    createSignedDownloadAttachment,
  };
}

describe("paid coaching preparation access", () => {
  it("uses the workspace and canonical confirmed booking before exposing preparation configuration", async () => {
    const { service, getByEngagement, getConfirmedBooking } = fixture();
    expect(await service.resolve(scope, {})).toMatchObject({ kind: "confirmed", config });
    expect(getByEngagement).toHaveBeenCalledWith(scope, undefined);
    expect(getConfirmedBooking).toHaveBeenCalledWith({
      tenantId: scope.tenantId,
      workspaceId: scope.workspaceId,
      holdId: "hold",
    });
    getConfirmedBooking.mockResolvedValue(null);
    expect(await service.resolve(scope, {})).toEqual({ kind: "unavailable" });
  });

  it("keeps serving the originally booked questionnaire when the offer template is cleared", async () => {
    const { service, getByEngagement } = fixture();
    const repo = mock<ConstructorParameters<typeof GetCoachingPrepFormUseCase>[0]["repo"]>();
    repo.findSessionByPrepTokenHash.mockResolvedValue({
      ...scope,
      id: "session",
      engagement: { id: scope.engagementId, locale: "en", offer: { prepFormTemplate: null } },
    } as NonNullable<Awaited<ReturnType<typeof repo.findSessionByPrepTokenHash>>>);
    const getForm = new GetCoachingPrepFormUseCase({ prepAccess: service, repo, logger: mock() });

    await expect(
      getForm.execute({ sessionId: "session", token: "token" }, scope)
    ).resolves.toMatchObject({
      ok: true,
      value: { questionnaire: { title: "Preparation" } },
    });
    getByEngagement.mockResolvedValue(null);
    await expect(
      getForm.execute({ sessionId: "session", token: "token" }, scope)
    ).resolves.toMatchObject({
      ok: false,
    });
  });

  it("lets only the assigned coach download the matching client's preparation document", async () => {
    const { service, findSessionById, createSignedDownloadAttachment } = fixture();
    const context = { ...scope, userId: "coach" };
    await expect(service.download("someone-else", "session", context)).rejects.toBeInstanceOf(
      NotFoundException
    );
    await expect(
      service.download("client", "session", { ...context, userId: "other-coach" })
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(createSignedDownloadAttachment).not.toHaveBeenCalled();
    await expect(service.download("client", "session", context)).resolves.toEqual({
      url: "https://documents.example.test/document",
    });
    expect(findSessionById).toHaveBeenCalledWith(scope.tenantId, scope.workspaceId, "session");
    expect(createSignedDownloadAttachment).toHaveBeenCalledTimes(1);
  });
});
