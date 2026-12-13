import { randomUUID } from "node:crypto";
import { PrismaService } from "@corely/data";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { GetWorkspacePermissionsUseCase } from "../../identity/public";
import type { TenantEntitlementService } from "../../platform/public";
import { VendorBillSpendReader } from "../../purchasing/vendor-bill-spend.public";
import { projectBudgetUtilization } from "../domain/budget-utilization";

const database = process.env.BUDGETS_TEST_DATABASE_URL;

describe.skipIf(!database)("Purchasing bill spend snapshot with PostgreSQL", () => {
  const tenantId = randomUUID();
  const workspaceId = randomUUID();
  const ctx = { tenantId, workspaceId, userId: "reader" };
  const billDate = new Date("2026-04-30T00:00:00Z");
  let prisma: PrismaService;
  let reader: VendorBillSpendReader;

  beforeAll(async () => {
    const url = new URL(database!);
    if (
      !["localhost", "127.0.0.1"].includes(url.hostname) ||
      url.pathname !== "/corely_budgets_test"
    ) {
      throw new Error(
        "BUDGETS_TEST_DATABASE_URL must point to a local corely_budgets_test database."
      );
    }
    process.env.DATABASE_URL = database;
    prisma = new PrismaService();
    const permissions = {
      execute: async ({ userId }) => ({
        permissions: { allowed: userId === ctx.userId ? ["purchasing.read"] : [], denied: [] },
      }),
    } as GetWorkspacePermissionsUseCase;
    const entitlements = { isAppEnabled: async () => true } as unknown as TenantEntitlementService;
    reader = new VendorBillSpendReader(prisma, permissions, entitlements);
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma?.onModuleDestroy();
  });

  it("reconciles April using the latest settlement state, isolated from other owners and months", async () => {
    const base = {
      tenantId,
      workspaceId,
      billDate,
      currency: "EUR",
      status: "APPROVED" as const,
      subtotalCents: 10000,
      taxCents: 0,
      totalCents: 10000,
      paidCents: 0,
      dueCents: 10000,
    };
    const bill = await prisma.vendorBill.create({
      data: {
        ...base,
        lines: {
          create: {
            description: "Synthetic supplies",
            quantity: 1,
            unitCostCents: 10000,
            category: "Supplies",
          },
        },
      },
    });
    await prisma.vendorBill.createMany({
      data: [
        { ...base, workspaceId: null },
        { ...base, workspaceId: randomUUID() },
        { ...base, tenantId: randomUUID() },
        { ...base, billDate: new Date("2026-05-01T00:00:00Z") },
        { ...base, status: "DRAFT" },
      ],
    });
    const unsupported = await prisma.vendorBill.create({ data: { ...base, currency: "USD" } });
    const read = async () => projectBudgetUtilization(await reader.read("2026-04", ctx));
    const approved = await read();
    expect(approved).toMatchObject({
      status: "available",
      committedCents: 10000,
      actualCents: 0,
      bills: [{ billId: bill.id, billDate: "2026-04-30", category: "supplies" }],
      excluded: [{ billId: unsupported.id, reason: "unsupportedCurrency" }],
    });

    const payment = await prisma.$transaction(async (tx) => {
      const recorded = await tx.billPayment.create({
        data: {
          vendorBillId: bill.id,
          tenantId,
          amountCents: 4000,
          paymentDate: new Date("2026-05-02T00:00:00Z"),
          currency: "EUR",
          method: "BANK_TRANSFER",
        },
      });
      await tx.vendorBill.update({
        where: { id: bill.id },
        data: { status: "PARTIALLY_PAID", dueCents: 6000, paidCents: 4000 },
      });
      return recorded;
    });
    const partial = {
      status: "available",
      committedCents: 6000,
      actualCents: 4000,
      bills: [
        { billId: bill.id, payments: [{ id: payment.id, date: "2026-05-02", amountCents: 4000 }] },
      ],
    };
    expect(await read()).toMatchObject(partial);
    expect(await read()).toMatchObject(partial);
    await prisma.$transaction([
      prisma.billPayment.update({ where: { id: payment.id }, data: { reversedAt: new Date() } }),
      prisma.vendorBill.update({
        where: { id: bill.id },
        data: { status: "APPROVED", dueCents: 10000, paidCents: 0 },
      }),
    ]);
    expect(await read()).toMatchObject({
      status: "available",
      committedCents: 10000,
      actualCents: 0,
      bills: [{ payments: [] }],
    });
    await prisma.vendorBill.update({ where: { id: bill.id }, data: { status: "VOID" } });
    expect(await read()).toMatchObject({
      status: "available",
      committedCents: 0,
      actualCents: 0,
      bills: [],
      excluded: [{ reason: "unsupportedCurrency" }],
    });
    expect(await reader.read("2026-04", { ...ctx, userId: "denied" })).toEqual({
      status: "unavailable",
      reason: "sourceAccess",
    });
  });
});
