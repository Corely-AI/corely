import { ok, type TransactionContext } from "@corely/kernel";
import { describe, expect, it } from "vitest";
import { mock } from "vitest-mock-extended";
import { StartPaidBookingCheckoutUseCase } from "./start-paid-booking-checkout.usecase";

type Deps = ConstructorParameters<typeof StartPaidBookingCheckoutUseCase>;

describe("paid coaching checkout deadline", () => {
  it.each([false, true])("saves prep and expiry (appointment prep %s)", async (appointmentPrep) => {
    const payments = mock<Deps[0]>();
    const holds = mock<Deps[1]>();
    const services = mock<Deps[2]>();
    const templates = mock<Deps[3]>();
    const availability = mock<Deps[4]>();
    const verification = mock<Deps[5]>();
    const book = mock<Deps[6]>();
    const checkouts = mock<Deps[7]>();
    const repository = mock<Deps[8]>();
    const providers = mock<Deps[9]>();
    const ids = mock<Deps[11]>();
    const commands = mock<Deps[12]>();
    const outbox = mock<Deps[13]>();
    const tx = mock<TransactionContext>();

    const now = new Date("2030-07-14T08:00:00Z");
    const startAt = new Date("2030-07-14T10:00:00Z");
    const scope = { tenantId: "tenant", workspaceId: "workspace" };
    const service = {
      serviceId: "service",
      serviceName: "Consultation",
      resourceId: "resource",
      coachUserId: "coach",
      approvedByUserId: "manager",
      signTemplateRevision: 1,
      signTemplateId: "00000000-0000-4000-8000-000000000001",
      signRoleId: "client",
      signConsent: "Agree",
      refundPolicy: "FULL_REFUND" as const,
      autoSendAfterPayment: true,
      priceCents: 5000,
      currency: "EUR",
      durationMinutes: 45,
      signatureDeadlineMinutesBeforeStart: 60,
      bufferBeforeMinutes: 0,
      bufferAfterMinutes: 0,
      programme: { sessionCount: 12, intervalWeeks: 1 },
      prep: {
        template: {
          title: { en: "Preparation" },
          questions: [],
        },
        hoursBeforeSession: 24,
        emailSubject: "Preparation form",
        emailBody: "Complete before your session.",
        meetingUrl: "https://video.example.invalid/session",
      },
    };
    services.lockForCheckout.mockResolvedValue(service);
    templates.execute.mockResolvedValue({ roleId: "client" });
    verification.verify.mockResolvedValue({
      partyId: "party",
      name: "Client",
      email: "client@example.invalid",
    });
    availability.forPaidService.mockResolvedValue({
      timezone: "UTC",
      availableDays: ["2030-07-14"],
      timeSlots: [
        {
          startAt: startAt.toISOString(),
          endAt: "2030-07-14T10:45:00.000Z",
          resourceId: "resource",
          staffId: null,
          staffName: null,
        },
      ],
    });
    // No booking studio, so the coach's own availability decides the zone.
    availability.resourceTimezone.mockResolvedValue("Europe/Berlin");
    holds.create.mockResolvedValue(mock<Awaited<ReturnType<Deps[1]["create"]>>>({ startAt }));
    type Booked = Extract<
      Awaited<ReturnType<Deps[6]["bookAgainstBookingHold"]>>,
      { ok: true }
    >["value"];
    book.bookAgainstBookingHold.mockResolvedValue(
      ok({
        engagement: mock<Booked["engagement"]>({ id: "engagement" }),
        session: mock<Booked["session"]>({ id: "session" }),
      })
    );
    checkouts.save.mockImplementation(async (_scope, snapshot) => {
      checkouts.getByEngagement.mockResolvedValue(snapshot);
    });
    type Payment = NonNullable<Awaited<ReturnType<Deps[8]["findPaymentById"]>>>;
    repository.findPaymentById.mockResolvedValue(
      mock<Payment>({
        workspaceId: "workspace",
        status: "pending",
        providerCheckoutUrl: "https://checkout.example.invalid",
      })
    );
    repository.findEngagementById.mockResolvedValue(
      mock<NonNullable<Awaited<ReturnType<Deps[8]["findEngagementById"]>>>>()
    );
    ids.newId.mockReturnValueOnce("hold").mockReturnValueOnce("payment");

    const persisted = { engagementId: "engagement", paymentId: "payment" };
    commands.runTransactional.mockImplementationOnce(async (_key, run) => run(tx));
    commands.runTransactional.mockResolvedValueOnce(persisted);
    const checkout = new StartPaidBookingCheckoutUseCase(
      payments,
      holds,
      services,
      templates,
      availability,
      verification,
      book,
      checkouts,
      repository,
      providers,
      { now: () => now },
      ids,
      commands,
      outbox,
      mock(),
      mock(),
      mock<Deps[16]>({ COACHING_APPOINTMENT_PREP_ENABLED: appointmentPrep }),
      mock<Deps[17]>()
    );
    const request = {
      scope,
      service,
      startAt,
      verificationToken: "fixture-token",
      idempotencyKey: "fixture-operation",
      receiptUrl: new URL("https://backoffice.example.invalid/coaching"),
    };

    await expect(checkout.execute(request)).resolves.toMatchObject(persisted);
    await expect(checkout.execute(request)).resolves.toMatchObject(persisted);
    expect(checkouts.save).toHaveBeenCalledOnce();
    expect(checkouts.save.mock.calls[0]?.[1].prep).toEqual({
      ...service.prep,
      meetingUrl: appointmentPrep ? undefined : service.prep.meetingUrl,
    });
    expect(checkouts.save.mock.calls[0]?.[1].programme).toMatchObject({
      sessionCount: 12,
      timezone: "Europe/Berlin",
      firstStartAt: startAt.toISOString(),
    });
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
    expect(outbox.enqueue).toHaveBeenCalledWith(
      {
        tenantId: "tenant",
        eventType: "coaching.booking.recheck.v1",
        dispatch: "outbox-only",
        availableAt: new Date("2030-07-14T08:10:00.000Z"),
        payload: {
          workspaceId: "workspace",
          engagementId: "engagement",
          deadline: "checkout",
          dueAt: "2030-07-14T08:10:00.000Z",
        },
      },
      tx
    );
  });
});
