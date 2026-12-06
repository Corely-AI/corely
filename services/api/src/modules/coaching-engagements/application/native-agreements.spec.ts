import { describe, expect, it, vi } from "vitest";
import { mock } from "vitest-mock-extended";
import { NativeCoachingAgreements, type PaidCoachingAgreement } from "./native-agreements";
import type { CoachingEngagementRecord, CoachingOfferRecord } from "../domain/coaching.types";

vi.mock("../../sign/public", () => ({
  CreateSignRequestDraftUseCase: class {},
  SendSignRequestUseCase: class {},
}));
vi.mock("../../booking/public", () => ({ CoachingBookingHolds: class {} }));
vi.mock("../../party/public", () => ({ CUSTOMER_QUERY_PORT: "fixture/customer-query" }));

type Dependencies = ConstructorParameters<typeof NativeCoachingAgreements>;

const agreement: PaidCoachingAgreement = {
  tenantId: "tenant",
  workspaceId: "workspace",
  engagementId: "engagement",
  bookingHoldId: "hold",
  clientPartyId: "client-party",
  clientName: "Sample Client",
  clientEmail: "client@example.invalid",
  approvedByUserId: "approver",
  signTemplateId: "00000000-0000-4000-8000-000000000001",
  signTemplateRevision: 7,
  signRoleId: "signer",
  signConsent: "I consent to sign this agreement electronically.",
  signatureDeadline: "2030-07-14T08:30:00Z",
};

function fixture() {
  const repo = mock<Dependencies[0]>();
  const create = mock<Dependencies[1]>();
  const send = mock<Dependencies[2]>();
  const customers = mock<Dependencies[3]>();
  const uow = mock<Dependencies[4]>();
  const holds = mock<Dependencies[5]>();
  const now = new Date("2030-07-14T08:00:00Z");
  const hold = {
    id: agreement.bookingHoldId,
    status: "ACTIVE" as const,
    serviceOfferingId: "service",
    expiresAt: new Date("2030-07-14T08:45:00Z"),
    startAt: new Date("2030-07-14T09:00:00Z"),
    endAt: new Date("2030-07-14T10:00:00Z"),
    bookedByPartyId: agreement.clientPartyId,
    bookedByName: agreement.clientName,
    bookedByEmail: agreement.clientEmail,
    confirmedBookingId: null,
  };
  holds.get.mockResolvedValue(hold);
  const tx = mock<Parameters<Parameters<Dependencies[4]["withinTransaction"]>[0]>[0]>();
  uow.withinTransaction.mockImplementation(async (write) => write(tx));

  const engagement = mock<CoachingEngagementRecord & { offer: CoachingOfferRecord }>({
    id: agreement.engagementId,
    tenantId: agreement.tenantId,
    workspaceId: agreement.workspaceId,
    clientPartyId: agreement.clientPartyId,
    paymentStatus: "captured",
    contractStatus: "pending",
    status: "pending_signature",
  });
  repo.findEngagementById.mockResolvedValue(engagement);
  repo.nativeAgreementEvent.mockResolvedValue(null);
  const canonicalSha256 = "a".repeat(64);
  const requestId = "00000000-0000-4000-8000-000000000002";
  create.execute.mockResolvedValue({
    requestId,
    canonicalSha256,
    templateId: agreement.signTemplateId,
    templateRevision: agreement.signTemplateRevision,
    title: "Coaching agreement",
    status: "DRAFT",
    routing: "parallel",
    recipients: [
      { roleId: agreement.signRoleId, name: agreement.clientName, email: agreement.clientEmail },
    ],
  });

  return {
    repo,
    create,
    send,
    customers,
    tx,
    requestId,
    canonicalSha256,
    useCase: new NativeCoachingAgreements(repo, create, send, customers, uow, holds, {
      now: () => now,
    }),
    hold,
    holds,
    now,
    engagement,
  };
}

describe("NativeCoachingAgreements.sendPaid", () => {
  it("binds the snapshot recipient and revision to the paid hold and reuses the request on retry", async () => {
    const f = fixture();
    f.send.execute.mockRejectedValueOnce(new Error("delivery unavailable"));
    await expect(f.useCase.sendPaid(agreement)).rejects.toThrow("delivery unavailable");
    f.repo.nativeAgreementEvent.mockResolvedValue({ engagementId: agreement.engagementId });
    await f.useCase.sendPaid(agreement);

    expect(f.create.execute).toHaveBeenCalledTimes(2);
    expect(f.create.execute.mock.calls[0]).toEqual(f.create.execute.mock.calls[1]);
    expect(f.create.execute).toHaveBeenCalledWith(
      {
        tenantId: agreement.tenantId,
        workspaceId: agreement.workspaceId,
        userId: agreement.approvedByUserId,
      },
      {
        templateId: agreement.signTemplateId,
        templateRevision: agreement.signTemplateRevision,
        routing: "parallel",
        recipients: [
          {
            roleId: agreement.signRoleId,
            name: agreement.clientName,
            email: agreement.clientEmail,
          },
        ],
      },
      expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/),
      f.tx
    );
    expect(f.repo.createTimelineEntry).toHaveBeenCalledTimes(1);
    expect(f.repo.createTimelineEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          bookingHoldId: agreement.bookingHoldId,
          requestId: f.requestId,
        }),
      }),
      f.tx
    );
    expect(f.send.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({ userId: agreement.approvedByUserId }),
      f.requestId,
      expect.objectContaining({
        expiresAt: agreement.signatureDeadline,
        canonicalSha256: f.canonicalSha256,
        consent: agreement.signConsent,
      }),
      f.tx
    );
    expect(f.customers.getCustomerBillingSnapshot).not.toHaveBeenCalled();
  });

  it("checks booking state inside the same transaction before sending a request", async () => {
    const f = fixture();
    f.holds.get.mockResolvedValue({ ...f.hold, expiresAt: f.now });
    await f.useCase.sendPaid(agreement);
    f.holds.get.mockResolvedValue({ ...f.hold, status: "CANCELLED" });
    await f.useCase.sendPaid(agreement);

    const scope = {
      tenantId: agreement.tenantId,
      workspaceId: agreement.workspaceId,
      engagementId: agreement.engagementId,
    };
    expect(f.repo.lockInvoiceIssuance).toHaveBeenCalledWith(scope, f.tx);
    expect(f.holds.get).toHaveBeenCalledWith(
      { tenantId: scope.tenantId, workspaceId: scope.workspaceId, holdId: agreement.bookingHoldId },
      f.tx
    );
    expect(f.create.execute).not.toHaveBeenCalled();
    expect(f.send.execute).not.toHaveBeenCalled();
  });

  it("leaves a mismatched client or unpaid engagement without a Sign request", async () => {
    const f = fixture();
    await f.useCase.sendPaid({ ...agreement, clientPartyId: "other-party" });
    f.repo.findEngagementById.mockResolvedValue({ ...f.engagement, paymentStatus: "pending" });
    await f.useCase.sendPaid(agreement);
    expect(f.create.execute).not.toHaveBeenCalled();
    expect(f.send.execute).not.toHaveBeenCalled();
  });
});
