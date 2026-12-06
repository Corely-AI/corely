import { describe, expect, it, vi } from "vitest";
import { mock } from "vitest-mock-extended";
import { err, ok, ValidationError } from "@corely/kernel";
import type { InvoiceDto } from "@corely/contracts";
import type {
  CoachingEngagementRecord,
  CoachingOfferRecord,
  CoachingPaymentRecord,
  CoachingSessionRecord,
} from "../../../../../coaching-engagements/domain/coaching.types";
import { CoachingPaymentCapturedHandler } from "./coaching-payment-captured.handler";

vi.mock("../../../../../coaching-engagements/public", () => ({
  CoachingBookingCheckoutStore: class {},
  NativeCoachingAgreements: class {},
  PaidCoachingBookingResolution: class {},
}));
vi.mock("../../../../../booking/public", () => ({ CoachingBookingHolds: class {} }));
vi.mock(
  "../../../../../coaching-engagements/infrastructure/persist/prisma-coaching-engagement-repository.adapter",
  () => ({
    PrismaCoachingEngagementRepositoryAdapter: class {},
  })
);
vi.mock("../../../../../invoices/application/invoices.application", () => ({
  InvoicesApplication: class {},
}));
vi.mock(
  "../../../../../invoices/infrastructure/adapters/prisma-invoice-repository.adapter",
  () => ({
    PrismaInvoiceRepoAdapter: class {},
  })
);
vi.mock("../../../../../documents/application/documents.application", () => ({
  DocumentsApplication: class {},
}));
vi.mock("../coaching-workflow.helpers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../coaching-workflow.helpers")>()),
  buildLocalizedOfferTitle: () => "Coaching",
}));

type Dependencies = ConstructorParameters<typeof CoachingPaymentCapturedHandler>;
const now = new Date("2030-07-14T08:30:00Z");
const scope = { tenantId: "tenant", workspaceId: "workspace", engagementId: "engagement" };
const event = mock<Parameters<CoachingPaymentCapturedHandler["handle"]>[0]>({
  tenantId: scope.tenantId,
  payload: {
    workspaceId: scope.workspaceId,
    engagementId: scope.engagementId,
    checkoutSessionId: "checkout",
  },
});

function fixture() {
  const repo = mock<Dependencies[0]>();
  const createInvoice = mock<Dependencies[1]["createInvoice"]>();
  const getInvoicePdf = mock<Dependencies[3]["getInvoicePdf"]>();
  const invoiceRepo = mock<Dependencies[2]>();
  const checkouts = mock<Dependencies[10]>();
  const holds = mock<Dependencies[11]>();
  const agreements = mock<Dependencies[12]>();
  const uow = mock<Dependencies[13]>();
  const resolution = mock<NonNullable<Dependencies[14]>>();
  const engagement = mock<CoachingEngagementRecord & { offer: CoachingOfferRecord }>({
    ...scope,
    id: scope.engagementId,
    clientPartyId: "client-party",
    invoiceId: null,
    contractStatus: "pending",
  });
  const payment = mock<CoachingPaymentRecord>({
    ...scope,
    id: "payment",
    providerCheckoutSessionId: "checkout",
    status: "captured",
  });
  repo.findEngagementById.mockResolvedValue(engagement);
  repo.findLatestPaymentByEngagement.mockResolvedValue(payment);
  type Checkout = NonNullable<Awaited<ReturnType<Dependencies[10]["getByEngagement"]>>>;
  checkouts.getByEngagement.mockResolvedValue(
    mock<Checkout>({
      bookingHoldId: "expired-hold",
      clientPartyId: engagement.clientPartyId,
      signatureDeadline: "2030-07-20T08:30:00Z",
    })
  );
  holds.get.mockResolvedValue(null);
  uow.withinTransaction.mockRejectedValue(new Error("Invoice store unavailable"));
  const handler = new CoachingPaymentCapturedHandler(
    repo,
    mock({ createInvoice }),
    invoiceRepo,
    mock({ getInvoicePdf }),
    mock(),
    mock(),
    mock(),
    mock(),
    { now: () => now },
    mock({ API_BASE_URL: "https://api.example.test" }),
    checkouts,
    holds,
    agreements,
    uow,
    resolution
  );
  return {
    handler,
    uow,
    resolution,
    agreements,
    payment,
    engagement,
    checkouts,
    createInvoice,
    getInvoicePdf,
    invoiceRepo,
    repo,
  };
}

describe("late paid booking capture", () => {
  it("preserves the legacy invoice when issuing the meeting link", async () => {
    const { handler, engagement, checkouts, createInvoice, getInvoicePdf, invoiceRepo, repo } =
      fixture();
    checkouts.getByEngagement.mockResolvedValue(null);
    engagement.contractStatus = "signed";
    engagement.offer = mock<CoachingOfferRecord>({ prepFormTemplate: null });
    invoiceRepo.findBySource.mockResolvedValue(null);
    createInvoice.execute.mockResolvedValue(
      ok({
        invoice: mock<InvoiceDto>({
          id: "invoice",
          status: "PAID",
          payments: [
            mock<NonNullable<InvoiceDto["payments"]>[number]>({ note: "coaching-payment:payment" }),
          ],
        }),
      })
    );
    getInvoicePdf.execute.mockResolvedValue(err(new ValidationError("No PDF generated yet")));
    repo.listSessions.mockResolvedValue({
      items: [mock<CoachingSessionRecord>({ id: "session", meetingLink: null })],
      total: 1,
    });

    await handler.handle(event);
    expect(repo.updateEngagement).toHaveBeenLastCalledWith(
      expect.objectContaining({ invoiceId: "invoice", status: "ready" }),
      undefined
    );
  });

  it("releases an expired hold independently of invoice failure and retries invoice after refund", async () => {
    const { handler, uow, resolution, agreements, payment, engagement } = fixture();
    await expect(handler.handle(event)).rejects.toThrow("Invoice store unavailable");
    expect(resolution.resolve).toHaveBeenCalledWith(scope);
    expect(agreements.sendPaid).not.toHaveBeenCalled();

    payment.status = "refunded";
    engagement.contractStatus = "failed";
    await expect(handler.handle(event)).rejects.toThrow("Invoice store unavailable");
    expect(uow.withinTransaction).toHaveBeenCalledTimes(2);
    expect(agreements.sendPaid).not.toHaveBeenCalled();
  });
});
