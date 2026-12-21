import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { mock } from "vitest-mock-extended";
import { PaidCoachingPolicySchema, type ApprovedPaidCoachingPolicy } from "@corely/contracts";
import type { AuditPort, TransactionContext, UnitOfWorkPort } from "@corely/kernel";
import type { GetPublishedSingleSignerTemplateUseCase } from "../../../sign/public";
import { BookingResource, ServiceOffering } from "../../domain/booking.entities";
import type {
  BookingRepositoryPort,
  HoldRepositoryPort,
  ResourceRepositoryPort,
  ServiceRepositoryPort,
} from "../ports/booking-repo.ports";
import type { PaidCoachingPolicyPort } from "../ports/paid-coaching-policy.port";
import type { BookingSourceAccess } from "./booking-source-access.usecase";
import {
  GetPaidCoachingServiceUseCase,
  ManagePaidCoachingServiceUseCase,
} from "./paid-coaching-service.usecase";
import { DeleteServiceOfferingUseCase } from "./delete-service.usecase";
import { UpdateServiceOfferingUseCase } from "./update-service.usecase";

vi.mock("../../../sign/public", () => ({
  GetPublishedSingleSignerTemplateUseCase: class {},
}));
vi.mock("./booking-source-access.usecase", () => ({
  BookingSourceAccess: class {},
}));

const context = { tenantId: "tenant", workspaceId: "workspace", userId: "coach" };
const input = {
  resourceId: "coach-resource",
  signTemplateId: "00000000-0000-4000-8000-000000000001",
  signTemplateRevision: 3,
  signConsent: "I agree to the coaching agreement.",
  signatureDeadlineMinutesBeforeStart: 1440,
  refundPolicy: "FULL_REFUND" as const,
  autoSendAfterPayment: true,
};

function setup() {
  const services = mock<ServiceRepositoryPort>();
  const resources = mock<ResourceRepositoryPort>();
  const bookings = mock<BookingRepositoryPort>();
  const access = mock<BookingSourceAccess>();
  const policies = mock<PaidCoachingPolicyPort>();
  const uow = mock<UnitOfWorkPort>();
  const audit = mock<AuditPort>();
  const templates = mock<GetPublishedSingleSignerTemplateUseCase>();
  const tx = mock<TransactionContext>();
  const now = new Date();
  const service = new ServiceOffering(
    "service",
    "tenant",
    "workspace",
    "Coaching",
    null,
    45,
    0,
    0,
    15000,
    "EUR",
    null,
    ["STAFF"],
    ["coaching"],
    false,
    now,
    now
  );
  const resource = new BookingResource(
    "coach-resource",
    "tenant",
    "workspace",
    "STAFF",
    "Coach",
    null,
    null,
    1,
    ["coaching"],
    null,
    true,
    now,
    now
  );
  const holds = mock<HoldRepositoryPort>();
  holds.hasActiveForService.mockResolvedValue(false);
  let hasHistory = false;
  let saved: ApprovedPaidCoachingPolicy | null = null;
  services.findById.mockResolvedValue(service);
  services.update.mockImplementation(async (value) => value);
  resources.findById.mockResolvedValue(resource);
  access.canReadWorkspace.mockResolvedValue(true);
  templates.execute.mockResolvedValue({ roleId: "client" });
  policies.get.mockImplementation(async () => saved);
  policies.hasHistory.mockImplementation(async () => hasHistory);
  policies.restoreStandard.mockImplementation(async () => {
    saved = null;
  });
  policies.set.mockImplementation(async (_tenant, _workspace, _service, value) => {
    saved = value;
    hasHistory = true;
  });
  uow.withinTransaction.mockImplementation(async (run) => run(tx));
  const manage = new ManagePaidCoachingServiceUseCase(
    services,
    resources,
    bookings,
    policies,
    access,
    templates,
    uow,
    audit,
    holds,
    { now: () => now },
    mock({ COACHING_APPOINTMENT_PREP_ENABLED: false })
  );
  const read = new GetPaidCoachingServiceUseCase(services, resources, policies, bookings);
  const update = new UpdateServiceOfferingUseCase(services, audit, bookings, policies, uow, access);
  const remove = new DeleteServiceOfferingUseCase(services, audit, bookings, policies, uow);
  return {
    remove,
    holds,
    now,
    manage,
    read,
    update,
    bookings,
    service,
    resource,
    services,
    policies,
    access,
    templates,
    audit,
    tx,
  };
}

describe("paid coaching service settings", () => {
  it("keeps the policy when a reservation is live and prevents reopening checkout after restoration", async () => {
    const { manage, read, holds, policies, tx, now, audit, services, remove, update } = setup();
    await manage.put(context, "service", input);
    holds.hasActiveForService.mockResolvedValueOnce(true);

    await expect(manage.restoreStandard(context, "service")).rejects.toThrow(
      "PaidCoaching:ActiveReservations"
    );
    expect(holds.hasActiveForService).toHaveBeenCalledWith(
      "tenant",
      "workspace",
      "service",
      now,
      tx
    );
    expect(policies.restoreStandard).not.toHaveBeenCalled();
    await expect(read.lockForCheckout("tenant", "workspace", "service", tx)).resolves.toMatchObject(
      {
        serviceId: "service",
      }
    );

    await expect(manage.restoreStandard(context, "service")).resolves.toBeNull();
    await expect(manage.restoreStandard(context, "service")).resolves.toBeNull();
    expect(policies.restoreStandard).toHaveBeenCalledOnce();
    await expect(read.lockForCheckout("tenant", "workspace", "service", tx)).resolves.toBeNull();
    expect(services.update).not.toHaveBeenCalled();
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: "booking.service.paid_coaching_restored" }),
      tx
    );
    await expect(
      update.execute({ serviceId: "service", isActive: true }, context)
    ).resolves.toMatchObject({
      isActive: true,
    });
    await expect(remove.execute("service", context)).rejects.toBeInstanceOf(ConflictException);
    expect(services.delete).not.toHaveBeenCalled();
  });

  it("requires workspace Booking manager access to restore standard booking", async () => {
    const { access, manage, policies } = setup();
    await manage.put(context, "service", input);
    access.canReadWorkspace.mockResolvedValue(false);

    await expect(manage.restoreStandard(context, "service")).rejects.toBeInstanceOf(
      ForbiddenException
    );
    expect(policies.restoreStandard).not.toHaveBeenCalled();
  });

  it("saves an approved published revision and round-trips the policy", async () => {
    const { manage, read, policies, audit, bookings, tx } = setup();
    const policy = await manage.put(context, "service", input);
    expect(policy).toMatchObject({
      ...input,
      signRoleId: "client",
      approvedByUserId: "coach",
      coachUserId: "coach",
    });
    expect(await manage.get(context, "service")).toEqual(policy);
    expect(await read.execute("tenant", "workspace", "service")).toMatchObject({
      serviceName: "Coaching",
      priceCents: 15000,
      currency: "EUR",
      durationMinutes: 45,
      signTemplateRevision: 3,
    });
    expect(bookings.lockMutation).toHaveBeenCalledWith(
      "tenant",
      "paid-coaching-service:service",
      tx
    );
    await manage.put(context, "service", input);
    expect(policies.set).toHaveBeenCalledTimes(1);
    expect(audit.log).toHaveBeenCalledTimes(1);
  });

  it("retains prior terms for a checkout that already captured its snapshot", async () => {
    const { manage, read, service } = setup();
    await manage.put(context, "service", input);
    const original = await read.execute("tenant", "workspace", "service");
    service.priceCents = 18500;
    await manage.put({ ...context, userId: "manager" }, "service", {
      ...input,
      signTemplateRevision: 4,
    });
    expect(original).toMatchObject({ priceCents: 15000, signTemplateRevision: 3 });
    expect(await read.execute("tenant", "workspace", "service")).toMatchObject({
      priceCents: 18500,
      signTemplateRevision: 4,
      approvedByUserId: "manager",
      coachUserId: "coach",
    });
  });

  it("rejects foreign service and staff, missing Sign publication, active service and invalid price", async () => {
    const { manage, service, services, resource, templates, policies } = setup();
    services.findById.mockResolvedValueOnce(null);
    await expect(manage.put(context, "other-service", input)).rejects.toBeInstanceOf(
      NotFoundException
    );
    service.isActive = true;
    await expect(manage.put(context, "service", input)).rejects.toThrow("private");
    service.isActive = false;
    resource.tags = [];
    await expect(manage.put(context, "service", input)).rejects.toThrow("staff");
    resource.tags = ["coaching"];
    templates.execute.mockRejectedValueOnce(new ConflictException("No published revision"));
    await expect(manage.put(context, "service", input)).rejects.toThrow("No published revision");
    service.priceCents = 0;
    await expect(manage.put(context, "service", input)).rejects.toThrow("positive price");
    expect(policies.set).not.toHaveBeenCalled();
    expect(
      PaidCoachingPolicySchema.safeParse({ ...input, signatureDeadlineMinutesBeforeStart: 0 })
        .success
    ).toBe(false);
  });

  it("prevents ordinary activation of a configured service and preserves standard edits", async () => {
    const { manage, read, update, access, service } = setup();
    await expect(
      update.execute({ serviceId: "service", isActive: true }, context)
    ).resolves.toMatchObject({ isActive: true });
    service.isActive = false;
    await manage.put(context, "service", { ...input, autoSendAfterPayment: false });
    expect(await read.execute("tenant", "workspace", "service")).toBeNull();
    await expect(update.execute({ serviceId: "service", isActive: true }, context)).rejects.toThrow(
      "stay private"
    );
    access.canReadWorkspace.mockResolvedValue(false);
    await expect(manage.get(context, "service")).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      update.execute({ serviceId: "service", priceCents: 1 }, context)
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
  it("keeps configured pricing usable without changing ordinary service pricing", async () => {
    const { manage, read, update, services, service } = setup();
    await expect(
      update.execute({ serviceId: "service", priceCents: 0 }, context)
    ).resolves.toMatchObject({ priceCents: 0 });
    await update.execute({ serviceId: "service", priceCents: 15000 }, context);
    await manage.put(context, "service", input);
    services.update.mockClear();

    for (const priceCents of [null, 0, -1]) {
      await expect(update.execute({ serviceId: "service", priceCents }, context)).rejects.toThrow(
        "positive price"
      );
    }
    await expect(update.execute({ serviceId: "service", currency: null }, context)).rejects.toThrow(
      "three-letter currency"
    );
    expect(services.update).not.toHaveBeenCalled();
    expect(service).toMatchObject({ priceCents: 15000, currency: "EUR" });

    await update.execute(
      { serviceId: "service", name: "Private coaching", priceCents: 16000 },
      context
    );
    expect(await read.execute("tenant", "workspace", "service")).toMatchObject({
      serviceName: "Private coaching",
      priceCents: 16000,
    });
  });
  it("retains paid coaching records while deleting ordinary services through the same transaction", async () => {
    const { bookings, manage, remove, services, audit, tx } = setup();
    await remove.execute("service", context);
    expect(services.delete).toHaveBeenCalledWith("service", "tenant", tx);
    await manage.put(context, "service", { ...input, autoSendAfterPayment: false });
    services.delete.mockClear();
    audit.log.mockClear();
    bookings.lockMutation.mockClear();

    await expect(remove.execute("service", context)).rejects.toThrow(
      "existing bookings and payments"
    );
    expect(bookings.lockMutation).toHaveBeenCalledWith(
      "tenant",
      "paid-coaching-service:service",
      tx
    );
    expect(services.delete).not.toHaveBeenCalled();
    expect(audit.log).not.toHaveBeenCalled();
  });
});
