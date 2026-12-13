import { randomUUID } from "node:crypto";
import type {
  PartyDto,
  RecordBillPaymentInput,
  RecordBillPaymentOutput,
  SetupStatusOutput,
} from "@corely/contracts";
import { PrismaUnitOfWork, type PrismaService } from "@corely/data";
import {
  ForbiddenError,
  NoopLogger,
  unwrap,
  type ClockPort,
  type IdGeneratorPort,
} from "@corely/kernel";
import { expect, it, vi } from "vitest";
import { mock, mockDeep } from "vitest-mock-extended";
import { PrismaIdempotencyStorageAdapter } from "../../../shared/infrastructure/persistence/prisma-idempotency-storage.adapter";
import type { SupplierQueryPort } from "../application/ports/supplier-query.port";
import { CreateVendorBillUseCase } from "../application/use-cases/create-vendor-bill.usecase";
import { PostVendorBillUseCase } from "../application/use-cases/post-vendor-bill.usecase";
import type { VendorBillDeps } from "../application/use-cases/purchasing-bill.deps";
import type { PaymentDeps } from "../application/use-cases/purchasing-payment.deps";
import { RecordBillPaymentUseCase } from "../application/use-cases/record-bill-payment.usecase";
import { UpdateVendorBillUseCase } from "../application/use-cases/update-vendor-bill.usecase";
import type { VietnameseVendorBillPosting } from "../application/vietnamese-vendor-bill-posting";
import { VendorBillAggregate } from "../domain/vendor-bill.aggregate";
import { PrismaVendorBillRepository } from "../infrastructure/adapters/prisma-vendor-bill-repository.adapter";
import { PrismaBillPaymentRepository } from "../infrastructure/adapters/prisma-bill-payment-repository.adapter";
import { PrismaVendorBillVatBasisAdapter } from "../infrastructure/adapters/prisma-vendor-bill-vat-basis.adapter";

type VendorBillDraftFixture = {
  prisma: PrismaService;
  context: { tenantId: string; workspaceId: string; userId: string };
  legalEntityId: string;
  supplierPartyId: string;
  now: Date;
  clock: ClockPort;
  ids: IdGeneratorPort;
};

export function registerVietnameseVendorBillDraftCases(getFixture: () => VendorBillDraftFixture) {
  it("preserves scoped draft creation, legacy replay and a pending imported basis across separate edits", async () => {
    const { prisma, context, legalEntityId, supplierPartyId, now, clock, ids } = getFixture();
    const { tenantId, workspaceId, userId } = context;
    const bills = new PrismaVendorBillRepository(prisma);
    const vietnamesePosting = mock<VietnameseVendorBillPosting>();
    let active = false;
    vietnamesePosting.resolveScope.mockImplementation(async (ctx, required = true) => {
      if (!active) {
        return null;
      }
      if (ctx.workspaceId !== workspaceId) {
        if (required) {
          throw new ForbiddenError("Fixture workspace is outside the pilot.");
        }
        return null;
      }
      return { tenantId, workspaceId, userId, legalEntityId };
    });
    const supplierQuery = mock<SupplierQueryPort>();
    supplierQuery.getSupplierById.mockResolvedValue(mock<PartyDto>({ id: supplierPartyId }));
    const idempotency = new PrismaIdempotencyStorageAdapter(prisma);
    const deps = Object.assign(mock<VendorBillDeps>(), {
      repo: bills,
      vietnamesePosting,
      clock,
      idGenerator: ids,
      logger: new NoopLogger(),
      idempotency,
      supplierQuery,
    });
    const create = new CreateVendorBillUseCase(deps);
    const update = new UpdateVendorBillUseCase(deps);
    const lineItems = [{ description: "Fixture service", quantity: 1, unitCostCents: 100_001 }];
    const header = {
      currency: "VND",
      supplierPartyId,
      billDate: "2026-11-21",
      dueDate: "2026-12-07",
    };
    const input = { ...header, lineItems, idempotencyKey: randomUUID() };
    const legacy = unwrap(await create.execute(input, context)).vendorBill;
    active = true;
    expect(unwrap(await create.execute(input, context)).vendorBill.id).toBe(legacy.id);
    const outsider = { ...context, workspaceId: randomUUID() };
    const otherLegacy = unwrap(
      await create.execute({ ...input, idempotencyKey: randomUUID() }, outsider)
    ).vendorBill;
    expect(otherLegacy.amountScale).toBeUndefined();
    const scopedInput = { ...input, expectedAmountScale: 0 as const, idempotencyKey: randomUUID() };
    expect(
      await create.execute({ ...scopedInput, expectedAmountScale: null }, context)
    ).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
    const pilot = unwrap(await create.execute(scopedInput, context)).vendorBill;
    expect(pilot.amountScale).toBe(0);
    const foreignReplayKey = randomUUID();
    await idempotency.store("purchasing.create-bill", tenantId, foreignReplayKey, {
      body: { vendorBill: pilot },
    });
    expect(
      await create.execute({ ...input, idempotencyKey: foreignReplayKey }, outsider)
    ).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
    active = false;
    expect(unwrap(await create.execute(scopedInput, context)).vendorBill.id).toBe(pilot.id);
    expect(
      await create.execute({ ...scopedInput, idempotencyKey: randomUUID() }, context)
    ).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
    const post = new PostVendorBillUseCase(deps);
    const accounting = mockDeep<PaymentDeps["accounting"]>();
    const recordPayment = new RecordBillPaymentUseCase(
      Object.assign(mock<PaymentDeps>(), {
        billRepo: bills,
        idempotency,
        accounting,
        logger: new NoopLogger(),
        vietnamesePosting,
      })
    );
    await prisma.vendorBill.update({ where: { id: pilot.id }, data: { status: "APPROVED" } });
    expect(await post.execute({ vendorBillId: pilot.id }, context)).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
    await prisma.vendorBill.update({ where: { id: pilot.id }, data: { status: "POSTED" } });
    expect(
      await recordPayment.execute(
        {
          vendorBillId: pilot.id,
          amountCents: 500,
          currency: "VND",
          paymentDate: "2026-11-28",
          method: "CASH",
        },
        context
      )
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(await prisma.billPayment.count({ where: { vendorBillId: pilot.id } })).toBe(0);
    active = true;
    const legacyPayment: RecordBillPaymentInput = {
      vendorBillId: legacy.id,
      amountCents: 500,
      currency: "VND",
      paymentDate: "2026-11-28",
      method: "CASH",
      idempotencyKey: randomUUID(),
    };
    await prisma.vendorBill.update({ where: { id: legacy.id }, data: { status: "POSTED" } });
    accounting.getSetupStatus.getStatus.mockResolvedValue(
      mock<SetupStatusOutput>({
        settings: mock<NonNullable<SetupStatusOutput["settings"]>>({
          reportingProfile: mock<
            NonNullable<NonNullable<SetupStatusOutput["settings"]>["reportingProfile"]>
          >({
            jurisdiction: "VN",
          }),
        }),
      })
    );
    const legacyResponse: RecordBillPaymentOutput = {
      vendorBill: {
        ...legacy,
        status: "PARTIALLY_PAID",
        totals: { ...legacy.totals, paidCents: 500, dueCents: legacy.totals.dueCents - 500 },
      },
    };
    await idempotency.store("purchasing.record-payment", tenantId, legacyPayment.idempotencyKey!, {
      body: legacyResponse,
    });
    expect(unwrap(await recordPayment.execute(legacyPayment, context))).toEqual(legacyResponse);
    expect(
      await recordPayment.execute({ ...legacyPayment, idempotencyKey: randomUUID() }, context)
    ).toMatchObject({
      ok: false,
      error: { code: "CONFLICT", message: expect.stringContaining("legacy accounting system") },
    });
    expect(await prisma.billPayment.count({ where: { vendorBillId: legacy.id } })).toBe(0);

    const uow = new PrismaUnitOfWork(prisma);
    const imported = VendorBillAggregate.createDraft({
      id: randomUUID(),
      tenantId,
      workspaceId,
      sourceFilename: "fixture-supplier-invoice.pdf",
      supplierPartyId: null,
      billDate: null,
      dueDate: null,
      currency: null,
      lineItems: [],
      now,
    });
    await uow.withinTransaction((tx) => bills.createOriginalDraft(imported, tx));
    expect(
      await update.execute(
        { vendorBillId: imported.id, lineItems, expectedAmountScale: null },
        context
      )
    ).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
    vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "true");
    const wideLines = [{ ...lineItems[0], unitCostCents: 2_500_000_001 }];
    const pending = unwrap(
      await update.execute(
        { vendorBillId: imported.id, lineItems: wideLines, expectedAmountScale: 0 },
        context
      )
    ).vendorBill;
    vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "false");
    expect(pending).toMatchObject({
      currency: null,
      pendingWholeDongBasis: true,
      totals: { totalCents: 2_500_000_001 },
    });
    const denominated = unwrap(
      await update.execute(
        { vendorBillId: imported.id, headerPatch: header, expectedAmountScale: 0 },
        context
      )
    ).vendorBill;
    expect(denominated).toMatchObject({
      currency: "VND",
      amountScale: 0,
      totals: { totalCents: 2_500_000_001 },
    });
    expect(denominated.pendingWholeDongBasis).toBeUndefined();

    const historicalId = randomUUID();
    await prisma.vendorBill.create({
      data: {
        id: historicalId,
        tenantId,
        workspaceId,
        sourceFilename: "historical.pdf",
        subtotalCents: 100_001,
        taxCents: 0,
        totalCents: 100_001,
        paidCents: 0,
        dueCents: 100_001,
        lines: { create: lineItems },
      },
    });
    const historical = unwrap(
      await update.execute({ vendorBillId: historicalId, headerPatch: header }, context)
    ).vendorBill;
    expect(historical).toMatchObject({ currency: "VND", totals: { totalCents: 100_001 } });
    expect(historical.amountScale).toBeUndefined();
  });

  it("reads legacy bill and payment amounts through every purchasing projection", async () => {
    vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "false");
    const {
      context: { tenantId, workspaceId },
      prisma,
      supplierPartyId,
      now,
    } = getFixture();
    const billId = randomUUID();
    const paymentId = randomUUID();
    await prisma.vendorBill.create({
      data: {
        id: billId,
        tenantId,
        workspaceId,
        supplierPartyId,
        billNumber: "VN-LEGACY-FIXTURE",
        currency: "VND",
        subtotalCents: 45_000,
        taxCents: 5_000,
        totalCents: 50_000,
        paidCents: 12_000,
        dueCents: 38_000,
        lines: { create: { description: "Legacy fixture", quantity: 1, unitCostCents: 45_000 } },
        payments: {
          create: {
            id: paymentId,
            tenantId,
            currency: "VND",
            paymentDate: now,
            method: "BANK_TRANSFER",
            amountCents: 12_000,
          },
        },
      },
    });
    const bills = new PrismaVendorBillRepository(prisma);
    const payments = new PrismaBillPaymentRepository(prisma);
    const basis = new PrismaVendorBillVatBasisAdapter(prisma, new PrismaUnitOfWork(prisma));
    const totals = {
      subtotalCents: 45_000,
      taxCents: 5_000,
      totalCents: 50_000,
      paidCents: 12_000,
      dueCents: 38_000,
    };
    expect(await bills.findById(tenantId, billId, workspaceId)).toMatchObject({
      amountScale: null,
      totals,
      lineItems: [{ unitCostCents: 45_000 }],
      payments: [{ amountCents: 12_000 }],
    });
    expect((await bills.list(tenantId, { workspaceId })).items).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: billId, totals })])
    );
    expect(
      await bills.findBySupplierBillNumber(tenantId, supplierPartyId, "VN-LEGACY-FIXTURE")
    ).toMatchObject({ totals });
    expect(await payments.findById(tenantId, paymentId)).toMatchObject({ amountCents: 12_000 });
    expect(await basis.read({ tenantId, workspaceId, billId })).toMatchObject({
      grossMinor: 50_000,
    });
  });
}
