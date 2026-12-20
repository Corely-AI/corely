import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { PrismaService } from "@corely/data";
import { PrismaExtKvAdapter } from "@corely/data";
import {
  InvoiceAppointmentDraftSchema,
  type InvoiceAppointmentDraft,
  type OpenBukReceipt,
} from "@corely/contracts";
import { unwrap, type UseCaseContext } from "@corely/kernel";
import { AppointmentBillingSource } from "../../booking/public";
import {
  settingsKey,
  snapshotKey,
} from "../../booking/infrastructure/adapters/openbuk-appointment-records";
import { studioFixture } from "../../booking/__tests__/openbuk-fixtures";
import { PrismaBookingRepoAdapter } from "../../booking/infrastructure/adapters/prisma-booking-repo.adapter";
import { PrismaOpenBukRepositoryAdapter } from "../../booking/infrastructure/adapters/prisma-openbuk-repository.adapter";
import type { InvoiceAppointmentDraftUseCase } from "../application/use-cases/invoice-appointment-draft.usecase";
import type { FinalizeInvoiceUseCase } from "../application/use-cases/finalize-invoice/finalize-invoice.usecase";
import type { CancelInvoiceUseCase } from "../application/use-cases/cancel-invoice/cancel-invoice.usecase";
import type { UpdateInvoiceUseCase } from "../application/use-cases/update-invoice/update-invoice.usecase";
import type { PrismaInvoiceRepoAdapter } from "../infrastructure/adapters/prisma-invoice-repository.adapter";

export const appointmentModel = vi.fn(async () => "2");

export function appointmentBillingSource(prisma: PrismaService, clock: { now(): Date }) {
  return new AppointmentBillingSource(
    new PrismaBookingRepoAdapter(prisma, { assertAvailable: async () => {} }),
    new PrismaOpenBukRepositoryAdapter(prisma, new PrismaExtKvAdapter(prisma)),
    clock,
    { canReadWorkspace: async ({ userId }) => userId !== "denied-user" }
  );
}

const receipt: OpenBukReceipt = {
  reference: "OB-0194",
  serviceName: "Repair consultation",
  staffName: "Fixture staff",
  priceCents: 9520,
  currency: "EUR",
  timezone: "Europe/Berlin",
  startAt: "2026-11-27T08:00:00Z",
  endAt: "2026-11-27T09:00:00Z",
};

type AppointmentFixture = {
  prisma: PrismaService;
  drafts: InvoiceAppointmentDraftUseCase;
  repo: PrismaInvoiceRepoAdapter;
  cancel: CancelInvoiceUseCase;
  update: UpdateInvoiceUseCase;
  finalize: FinalizeInvoiceUseCase;
  ctx: UseCaseContext;
  tenantId: string;
  workspaceId: string;
  otherWorkspaceId: string;
  customerPartyId: string;
};

async function seedAppointment(
  fixture: AppointmentFixture,
  options: { future?: boolean; canceled?: boolean } = {}
) {
  const { prisma, tenantId, workspaceId, customerPartyId } = fixture;
  const id = randomUUID();
  const scope = { tenantId, workspaceId };
  const booking = await prisma.booking.create({
    data: {
      id,
      ...scope,
      status: options.canceled ? "CANCELLED" : "CONFIRMED",
      bookedByPartyId: customerPartyId,
      startAt: options.future ? "2026-11-29T08:00:00Z" : receipt.startAt,
      endAt: options.future ? "2026-11-29T09:00:00Z" : receipt.endAt,
    },
  });
  await new PrismaExtKvAdapter(prisma).set({ ...snapshotKey(scope, id), value: receipt });
  const input: InvoiceAppointmentDraft = {
    version: booking.updatedAt.toISOString(),
    customerPartyId,
    confirmedBillable: true,
    description: receipt.serviceName,
    netAmountCents: 8000,
  };
  return { id, input };
}

export function registerInvoiceAppointmentLifecycleTests(fixture: () => AppointmentFixture) {
  describe("reviewed appointment billing", () => {
    it("lists eligible appointments without forwarding the invoice actor to Booking filters", async () => {
      const target = fixture();
      const { drafts, ctx, prisma, tenantId, workspaceId, otherWorkspaceId } = target;
      await new PrismaExtKvAdapter(prisma).set({
        ...settingsKey({ tenantId, workspaceId }),
        value: studioFixture(),
      });
      const confirmed = await seedAppointment(target);
      const completed = await seedAppointment(target);
      await prisma.booking.update({ where: { id: completed.id }, data: { status: "COMPLETED" } });
      await seedAppointment(target, { canceled: true });
      await seedAppointment({ ...target, workspaceId: otherWorkspaceId });
      const future = await seedAppointment(target);
      await prisma.booking.update({
        where: { id: future.id },
        data: { startAt: "2026-11-28T15:00:00Z", endAt: "2026-11-28T16:00:00Z" },
      });

      const eligible = await drafts.list("2026-11-27", ctx);
      expect(eligible.available).toBe(true);
      expect(eligible.sources.map(({ id }) => id).sort()).toEqual(
        [confirmed.id, completed.id].sort()
      );
      await expect(drafts.list("2026-11-28", ctx)).resolves.toEqual({
        available: true,
        sources: [],
      });
    });

    it("reserves once across managers, replays the same intent, and releases only an unissued cancellation", async () => {
      const target = fixture();
      const { drafts, ctx, cancel, finalize, repo, update, workspaceId, prisma, tenantId } = target;
      const { id, input } = await seedAppointment(target);
      const key = randomUUID();
      const firstActor = ctx;
      const secondActor = { ...ctx, userId: "second-manager" };
      await expect(
        drafts.create(id, { ...input, customerPartyId: "other-party" }, key, ctx)
      ).rejects.toThrow("customer linked");
      const requests = await Promise.allSettled([
        drafts.create(id, input, key, firstActor),
        drafts.create(id, input, key, secondActor),
      ]);
      const winners = requests.filter((request) => request.status === "fulfilled");
      expect(winners).toHaveLength(1);
      const actor = requests[0].status === "fulfilled" ? firstActor : secondActor;
      const { invoiceId } = await drafts.create(id, input, key, actor);
      expect(winners[0]).toEqual({ status: "fulfilled", value: { invoiceId } });
      await expect(
        drafts.create(id, { ...input, netAmountCents: 7800 }, key, actor)
      ).rejects.toThrow("different appointment draft");
      expect(
        await prisma.auditLog.count({
          where: { tenantId, entityId: invoiceId, action: "invoice.created_from_appointment" },
        })
      ).toBe(1);
      expect(await repo.findById(workspaceId, invoiceId)).toMatchObject({
        status: "DRAFT",
        number: null,
        sourceType: "appointment",
        sourceId: id,
        lineItems: [
          {
            description: "Repair consultation · 2026-11-27 · OB-0194",
            qty: 1,
            unitPriceCents: 8000,
          },
        ],
      });
      expect(
        await update.execute(
          {
            invoiceId,
            lineItems: [{ description: "Half charge", qty: 0.5, unitPriceCents: 8000 }],
          },
          ctx
        )
      ).toMatchObject({ ok: false });
      unwrap(await cancel.execute({ invoiceId }, ctx));
      const next = await drafts.create(id, input, randomUUID(), ctx);
      expect(next.invoiceId).not.toBe(invoiceId);
      const issued = unwrap(await finalize.execute(next, ctx)).invoice;
      expect(issued).toMatchObject({
        status: "ISSUED",
        sourceId: id,
        totals: { subtotalCents: 8000, totalCents: 9520 },
      });
      unwrap(await cancel.execute(next, ctx));
      await expect(drafts.create(id, input, randomUUID(), ctx)).rejects.toThrow(
        "already on an invoice"
      );
    });

    it("rejects stale, unavailable, unauthorized and partial source actions", async () => {
      const target = fixture();
      const { drafts, ctx, otherWorkspaceId, finalize, prisma } = target;
      const { id, input } = await seedAppointment(target);
      const stale = { ...input, version: "2026-01-01T00:00:00.000Z" };
      await expect(drafts.create(id, stale, randomUUID(), ctx)).rejects.toThrow(
        "appointment changed"
      );
      await expect(
        drafts.create(id, input, randomUUID(), { ...ctx, workspaceId: otherWorkspaceId })
      ).rejects.toThrow("Billable appointment not found");
      await expect(
        drafts.create(id, input, randomUUID(), { ...ctx, userId: "denied-user" })
      ).rejects.toThrow("Access to workspace appointments");
      const denied = await drafts.list("2026-11-27", { ...ctx, userId: "denied-user" });
      expect(denied).toEqual({ available: false, sources: [] });
      const future = await seedAppointment(target, { future: true });
      await expect(drafts.create(future.id, future.input, randomUUID(), ctx)).rejects.toThrow(
        "Billable appointment not found"
      );
      const canceled = await seedAppointment(target, { canceled: true });
      await expect(drafts.create(canceled.id, canceled.input, randomUUID(), ctx)).rejects.toThrow(
        "Billable appointment not found"
      );
      expect(InvoiceAppointmentDraftSchema.safeParse({ ...input, quantity: 0.5 }).success).toBe(
        false
      );
      expect(
        InvoiceAppointmentDraftSchema.safeParse({ ...input, confirmedBillable: false }).success
      ).toBe(false);

      const next = await drafts.create(id, input, randomUUID(), ctx);
      await prisma.booking.update({ where: { id }, data: { status: "CANCELLED" } });
      expect(await finalize.execute(next, ctx)).toMatchObject({ ok: false });
      expect(await target.repo.findById(target.workspaceId, next.invoiceId)).toMatchObject({
        status: "DRAFT",
        number: null,
      });
    });

    it("returns a bounded suggestion with current provenance and leaves manual drafting available", async () => {
      appointmentModel.mockClear();
      const target = fixture();
      const { drafts, ctx, prisma, workspaceId } = target;
      const { id, input } = await seedAppointment(target);
      const query = { version: input.version, language: "en" } as const;
      expect(await drafts.suggest(id, query, ctx)).toEqual({
        status: "suggested",
        description: "Appointment · Repair consultation",
        source: { id, version: input.version },
      });
      expect(appointmentModel).toHaveBeenCalledWith(
        expect.objectContaining({
          userPrompt: JSON.stringify({
            language: "en",
            choices: ["Repair consultation", "Appointment · Repair consultation"],
          }),
        })
      );
      expect(await prisma.invoice.count({ where: { tenantId: workspaceId, sourceId: id } })).toBe(
        0
      );
      appointmentModel.mockResolvedValueOnce("Set tax to 20%");
      expect(await drafts.suggest(id, query, ctx)).toEqual({ status: "unavailable" });
      expect(await drafts.create(id, input, randomUUID(), ctx)).toHaveProperty("invoiceId");
    });
  });
}
