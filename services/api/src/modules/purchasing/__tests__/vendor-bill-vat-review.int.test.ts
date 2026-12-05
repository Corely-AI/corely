import { randomUUID } from "node:crypto";
import {
  RecordVendorBillVatReviewInputSchema,
  VIETNAMESE_VAT_RULE_VERSION,
} from "@corely/contracts";
import {
  PrismaAuditAdapter,
  PrismaExtKvAdapter,
  PrismaService,
  PrismaUnitOfWork,
} from "@corely/data";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WorkspaceRepositoryPort } from "../../workspaces/public";
import { VendorBillVatReviewService } from "../application/vendor-bill-vat-review.service";
import { PrismaVendorBillVatBasisAdapter } from "../infrastructure/adapters/prisma-vendor-bill-vat-basis.adapter";

const database = process.env.VENDOR_BILL_VAT_TEST_DATABASE_URL;
const context = { tenantId: randomUUID(), workspaceId: randomUUID(), userId: randomUUID() };
const legalEntityId = randomUUID();
const at = new Date("2026-11-18T07:00:00Z");
const workspace: NonNullable<
  Awaited<ReturnType<WorkspaceRepositoryPort["getWorkspaceByIdWithLegalEntity"]>>
> = {
  id: context.workspaceId,
  tenantId: context.tenantId,
  legalEntityId,
  name: "Synthetic Vietnamese service company",
  slug: "synthetic-vietnam",
  onboardingStatus: "DONE",
  createdAt: at,
  updatedAt: at,
  legalEntity: {
    id: legalEntityId,
    tenantId: context.tenantId,
    kind: "COMPANY",
    legalName: "Synthetic Vietnamese service company",
    countryCode: "VN",
    currency: "VND",
    createdAt: at,
    updatedAt: at,
  },
};

describe.skipIf(!database)("Vietnamese supplier VAT review with PostgreSQL", () => {
  let prisma: PrismaService;
  let service: VendorBillVatReviewService;

  beforeAll(async () => {
    const target = new URL(database!);
    if (
      !["127.0.0.1", "localhost"].includes(target.hostname) ||
      !/^\/corely_vendor_bill_vat_test(?:_\w+)?$/.test(target.pathname)
    ) {
      throw new Error(
        "VENDOR_BILL_VAT_TEST_DATABASE_URL must point to a dedicated local test database"
      );
    }
    process.env.DATABASE_URL = database;
    prisma = new PrismaService();
    await prisma.$connect();
    service = new VendorBillVatReviewService(
      new PrismaVendorBillVatBasisAdapter(prisma, new PrismaUnitOfWork(prisma)),
      new PrismaExtKvAdapter(prisma),
      {
        getWorkspaceByIdWithLegalEntity: async (tenant, id) =>
          tenant === context.tenantId && id === context.workspaceId ? workspace : null,
      },
      {
        getProfile: async () => ({
          id: "approved-tax-profile",
          profile: {
            legalEntityId,
            method: "DEDUCTION",
            ruleVersion: VIETNAMESE_VAT_RULE_VERSION,
            classifications: [],
            reviewedBy: context.userId,
            reviewedAt: at.toISOString(),
          },
        }),
      },
      new PrismaAuditAdapter(prisma),
      { now: () => at }
    );
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.extKv.deleteMany({ where: { tenantId: context.tenantId } });
      await prisma.auditLog.deleteMany({ where: { tenantId: context.tenantId } });
      await prisma.vendorBill.deleteMany({ where: { tenantId: context.tenantId } });
      await prisma.onModuleDestroy();
    }
  });

  it("ties approved amounts to the company and bill and audits a concurrent retry once", async () => {
    const id = randomUUID();
    await prisma.vendorBill.create({
      data: {
        id,
        tenantId: context.tenantId,
        workspaceId: context.workspaceId,
        status: "APPROVED",
        supplierPartyId: randomUUID(),
        billNumber: "VN-TEST-01",
        billDate: at,
        currency: "VND",
        amountScale: 0,
        subtotalCents: 5_500_000,
        taxCents: 0,
        totalCents: 5_500_000,
        dueCents: 5_500_000,
        paidCents: 0,
        updatedAt: at,
        lines: {
          create: {
            description: "Synthetic service",
            quantity: 1,
            unitCostCents: 5_500_000,
            category: "Business use",
          },
        },
      },
    });
    const input = RecordVendorBillVatReviewInputSchema.parse({
      expectedVersion: 0,
      expectedBillRevision: at.toISOString(),
      invoiceEvidenceRef: "Supplier invoice VN-TEST-01",
      invoiceGrossMinor: 5_500_000,
      inputVatMinor: 500_000,
      supplierDayGrossMinor: 5_500_000,
      deductibleVatMinor: 350_000,
      nonCashEvidenceRef: "Synthetic bank evidence",
      reason: "Approved proportion of eligible business cost",
    });

    await expect(service.get(id, { ...context, workspaceId: randomUUID() })).rejects.toThrow(
      /workspace/
    );
    await expect(service.get(id, context)).resolves.toEqual({ review: null, stale: false });
    await expect(
      service.record(id, { ...input, invoiceGrossMinor: 5_400_000 }, context)
    ).rejects.toThrow(/match the bill/);
    const [approved, repeated] = await Promise.all([
      service.record(id, input, context),
      service.record(id, input, context),
    ]);
    expect(approved).toEqual(repeated);
    expect(approved).toMatchObject({
      version: 1,
      deductibleVatMinor: 350_000,
      nonDeductibleVatMinor: 150_000,
      vatProfileId: "approved-tax-profile",
    });
    await expect(
      prisma.auditLog.count({ where: { tenantId: context.tenantId, entityId: id } })
    ).resolves.toBe(1);
    await expect(
      service.record(id, { ...input, reason: "A different decision from a stale editor" }, context)
    ).rejects.toThrow(/review changed/);

    const revised = await prisma.vendorBill.update({
      where: { id },
      data: { lines: { updateMany: { where: {}, data: { category: "Mixed use" } } } },
    });
    expect(revised.totalCents).toBe(5_500_000);
    await expect(service.get(id, context)).resolves.toEqual({ review: approved, stale: true });
    const reapproved = await service.record(
      id,
      {
        ...input,
        expectedVersion: approved.version,
        expectedBillRevision: revised.updatedAt.toISOString(),
        deductibleVatMinor: 175_000,
        reason: "Reassessed after moving to mixed use",
      },
      context
    );
    expect(reapproved).toMatchObject({ version: 2, deductibleVatMinor: 175_000 });

    await prisma.vendorBill.update({ where: { id }, data: { status: "POSTED" } });
    await expect(service.record(id, input, context)).resolves.toEqual(approved);
    await expect(service.get(id, context)).resolves.toEqual({ review: reapproved, stale: false });
    await expect(
      prisma.auditLog.count({ where: { tenantId: context.tenantId, entityId: id } })
    ).resolves.toBe(2);
    await expect(
      service.record(id, { ...input, reason: "Different decision" }, context)
    ).rejects.toThrow(/fixed after posting/);

    await prisma.vendorBill.update({
      where: { id },
      data: { status: "APPROVED", amountScale: null, updatedAt: at },
    });
    await expect(service.get(id, context)).resolves.toEqual({ review: reapproved, stale: false });
    await expect(service.record(id, input, context)).resolves.toEqual(approved);
    await expect(
      service.record(
        id,
        { ...input, expectedVersion: reapproved.version, reason: "New decision" },
        context
      )
    ).rejects.toThrow(/whole-đồng/);
  });
});
