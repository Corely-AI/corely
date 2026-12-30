import { randomUUID } from "node:crypto";
import { FinanceRuleOwnerEventType } from "@corely/contracts";
import { PrismaExtKvAdapter, PrismaService, PrismaUnitOfWork } from "@corely/data";
import { parseLocalDate, type LoggerPort, type OutboxPort } from "@corely/kernel";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mock } from "vitest-mock-extended";
import type { SpendSafetyService } from "../../spend-safety/public";
import { SupplierTopUps } from "../application/supplier-top-ups";
import { ApproveVendorBillUseCase } from "../application/use-cases/approve-vendor-bill.usecase";
import type { VendorBillDeps } from "../application/use-cases/purchasing-bill.deps";
import { VendorBillReviewService } from "../application/vendor-bill-review";
import { VendorBillAggregate } from "../domain/vendor-bill.aggregate";
import { PrismaVendorBillRepository } from "../infrastructure/adapters/prisma-vendor-bill-repository.adapter";
import { PrismaSupplierQueryAdapter } from "../infrastructure/adapters/prisma-supplier-query.adapter";
import { SupplierTopUpStoreAdapter } from "../infrastructure/adapters/supplier-top-up-store.adapter";
import { VendorBillReviewStoreAdapter } from "../infrastructure/adapters/vendor-bill-review-store.adapter";

const database = process.env.SUPPLIER_TOP_UP_TEST_DATABASE_URL;
const tenantId = randomUUID();
const actor = { tenantId, workspaceId: randomUUID(), userId: randomUUID(), canManage: true };
const otherWorkspace = { ...actor, workspaceId: randomUUID() };
const day = parseLocalDate("2026-04-04");
const now = new Date("2026-04-04T12:00:00Z");
const topUpSupplier = randomUUID();
const normalSupplier = randomUUID();

describe.skipIf(!database)("supplier top-ups against disposable PostgreSQL", () => {
  let prisma: PrismaService;
  let bills: PrismaVendorBillRepository;
  let service: SupplierTopUps;
  let unitOfWork: PrismaUnitOfWork;
  const audit = { log: vi.fn() };

  beforeAll(async () => {
    const target = new URL(database!);
    if (
      !["127.0.0.1", "localhost"].includes(target.hostname) ||
      !/^\/corely_finance_949(?:_\w+)?$/.test(target.pathname)
    ) {
      throw new Error(
        "SUPPLIER_TOP_UP_TEST_DATABASE_URL must point to a local corely_finance_949 database"
      );
    }
    process.env.DATABASE_URL = database;
    prisma = new PrismaService();
    await prisma.$connect();
    bills = new PrismaVendorBillRepository(prisma);
    unitOfWork = new PrismaUnitOfWork(prisma);
    service = new SupplierTopUps({
      bills,
      unitOfWork,
      audit,
      suppliers: new PrismaSupplierQueryAdapter(prisma),
      store: new SupplierTopUpStoreAdapter(new PrismaExtKvAdapter(prisma), prisma),
      clock: { now: () => now },
    });
    for (const id of [topUpSupplier, normalSupplier]) {
      await prisma.party.create({
        data: {
          id,
          tenantId,
          kind: "ORGANIZATION",
          displayName: "Synthetic supplier",
          roles: { create: { tenantId, role: "SUPPLIER" } },
        },
      });
    }
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.vendorBill.deleteMany({ where: { tenantId } });
      await prisma.partyRole.deleteMany({ where: { tenantId } });
      await prisma.party.deleteMany({ where: { tenantId } });
      await prisma.extKv.deleteMany({ where: { tenantId } });
      await prisma.onModuleDestroy();
    }
  });

  async function draft(
    supplierId = topUpSupplier,
    workspaceId = actor.workspaceId,
    billNumber?: string
  ) {
    const id = randomUUID();
    const bill = VendorBillAggregate.createDraft({
      id,
      tenantId,
      workspaceId,
      supplierPartyId: supplierId,
      billDate: day,
      dueDate: day,
      billNumber: billNumber ?? id,
      currency: "CAD",
      sourceFilename: "supplier-original.pdf",
      lineItems: [
        {
          id: randomUUID(),
          description: "Synthetic supplier bill",
          quantity: 1,
          unitCostCents: 10000,
        },
      ],
      now,
    });
    await bills.create(tenantId, bill);
    return id;
  }

  const purpose = (sourceReference: string) => ({
    commandId: randomUUID(),
    expectedVersion: 0,
    purpose: "BALANCE_TOP_UP" as const,
    sourceReference,
    supportingEvidence: "Statement reference shown on original.",
  });

  it("isolates supplier defaults by workspace and requires current confirmation only for the applicable bills", async () => {
    const settings = {
      commandId: randomUUID(),
      expectedVersion: 0,
      purpose: "BALANCE_TOP_UP" as const,
    };
    await expect(
      service.setDefault({ ...actor, canManage: false }, topUpSupplier, settings)
    ).rejects.toThrow("Manage");
    await service.setDefault(actor, topUpSupplier, settings);
    expect(await service.setDefault(actor, topUpSupplier, settings)).toEqual({
      purpose: "BALANCE_TOP_UP",
      version: 1,
    });
    const first = await draft();
    const normal = await draft(normalSupplier);
    const isolated = await draft(topUpSupplier, otherWorkspace.workspaceId);
    expect((await service.view(actor, first)).suggestedPurpose).toBe("BALANCE_TOP_UP");
    expect((await service.view(actor, normal)).suggestedPurpose).toBe("INVOICE");
    expect((await service.view(otherWorkspace, isolated)).suggestedPurpose).toBe("INVOICE");
    await expect(service.view(otherWorkspace, first)).rejects.toThrow("not found");
    await expect(
      service.assertForApproval((await bills.findById(tenantId, first, actor.workspaceId))!)
    ).rejects.toThrow("Confirm");
    const command = purpose("TOP UP 123");
    const confirmed = await service.confirmPurpose(actor, first, command);
    expect(confirmed.confirmationCurrent).toBe(true);
    expect(await service.confirmPurpose(actor, first, command)).toEqual(confirmed);
    await expect(
      service.confirmPurpose(actor, normal, { ...purpose("top up 123"), expectedVersion: 0 })
    ).resolves.toMatchObject({ purpose: "BALANCE_TOP_UP" });
    await expect(
      service.confirmPurpose(actor, await draft(), purpose(" top  up 123 "))
    ).rejects.toThrow("already recorded");
    await expect(
      service.confirmPurpose(otherWorkspace, isolated, purpose("TOP UP 123"))
    ).resolves.toMatchObject({ purpose: "BALANCE_TOP_UP" });
    const edited = (await bills.findById(tenantId, first, actor.workspaceId))!;
    edited.billNumber = "supplied-corrected-invoice";
    await expect(service.assertForApproval(edited)).rejects.toThrow("Confirm");
    await prisma.vendorBill.update({ where: { id: first }, data: { status: "VOID" } });
    const replacement = await draft();
    await expect(
      service.confirmPurpose(actor, replacement, purpose("TOP UP 123"))
    ).resolves.toMatchObject({
      purpose: "BALANCE_TOP_UP",
      confirmationCurrent: true,
    });
  });

  it("reserves the printed number of an approved top-up as well as its source reference", async () => {
    const printedNumber = "SUPPLIER TOP UP 42";
    const id = await draft(topUpSupplier, actor.workspaceId, printedNumber);
    await service.confirmPurpose(actor, id, purpose("Source PREPAY42"));
    const safety = mock<SpendSafetyService>();
    const outbox = { enqueue: vi.fn<OutboxPort["enqueue"]>(async () => {}) };
    const review = new VendorBillReviewService(
      Object.assign(mock<ConstructorParameters<typeof VendorBillReviewService>[0]>(), {
        safety,
        topUps: service,
        store: new VendorBillReviewStoreAdapter(new PrismaExtKvAdapter(prisma)),
      })
    );
    const approve = new ApproveVendorBillUseCase(
      Object.assign(mock<VendorBillDeps>(), {
        repo: bills,
        review,
        unitOfWork,
        supplierQuery: new PrismaSupplierQueryAdapter(prisma),
        clock: { now: () => now },
        logger: mock<LoggerPort>(),
        audit,
        outbox,
      })
    );
    expect(await approve.execute({ vendorBillId: id }, actor)).toMatchObject({ ok: true });
    const [ownerEvent, ownerTransaction] = outbox.enqueue.mock.calls[0] ?? [];
    expect(ownerEvent).toMatchObject({
      tenantId,
      eventType: FinanceRuleOwnerEventType,
      payload: {
        workspaceId: actor.workspaceId,
        source: { kind: "BILL", id },
        event: "APPROVED",
      },
    });
    expect(Boolean(ownerTransaction)).toBe(true);
    expect(safety.assertClear).toHaveBeenCalledWith(
      { kind: "BILL", id },
      { tenantId, workspaceId: actor.workspaceId },
      expect.anything()
    );

    await expect(
      service.confirmPurpose(actor, await draft(), purpose("supplier  top up 42"))
    ).rejects.toThrow("already recorded");
    await expect(
      service.confirmPurpose(actor, await draft(normalSupplier), purpose(printedNumber))
    ).resolves.toMatchObject({ purpose: "BALANCE_TOP_UP" });
    await expect(
      service.confirmPurpose(
        otherWorkspace,
        await draft(topUpSupplier, otherWorkspace.workspaceId),
        purpose(printedNumber)
      )
    ).resolves.toMatchObject({ purpose: "BALANCE_TOP_UP" });
  });

  it("keeps payment independent while recording, matching and reversing supplier credit evidence", async () => {
    const id = await draft();
    await service.confirmPurpose(actor, id, purpose("CREDIT-SOURCE-1"));
    await prisma.vendorBill.update({
      where: { id },
      data: { status: "PAID", paidCents: 0, paidMinor: "10000", dueCents: 0, dueMinor: "0" },
    });
    expect(await service.view(actor, id)).toMatchObject({
      paidMinor: 10000,
      followUpCredit: true,
      creditStatus: "UNRECORDED",
    });
    await expect(
      service.confirmPurpose(actor, await draft(), purpose("CREDIT-SOURCE-1"))
    ).rejects.toThrow("already recorded");
    const initial = {
      action: "RECORD" as const,
      expectedVersion: 1,
      commandId: randomUUID(),
      creditDate: day,
      amountMinor: 40000,
      amountScale: 3,
      currency: "CAD",
      externalReference: "credit-partial",
      supportingEvidence: "Supplier statement evidence.",
    };
    const [first, replay] = await Promise.all([
      service.credit(actor, id, initial),
      service.credit(actor, id, initial),
    ]);
    expect(first).toEqual(replay);
    expect(first).toMatchObject({
      paidMinor: 10000,
      matchingCreditMinor: 4000,
      creditStatus: "PARTIAL",
    });
    await expect(
      service.credit(actor, id, { ...initial, expectedVersion: 2, commandId: randomUUID() })
    ).rejects.toThrow("already recorded");
    const mismatch = await service.credit(actor, id, {
      ...initial,
      expectedVersion: 2,
      commandId: randomUUID(),
      amountMinor: 6000,
      amountScale: 2,
      currency: "USD",
      externalReference: "credit-balance",
    });
    expect(mismatch).toMatchObject({
      paidMinor: 10000,
      matchingCreditMinor: 4000,
      creditStatus: "MISMATCHED",
    });
    await service.credit(actor, id, {
      action: "REVERSE",
      expectedVersion: 3,
      commandId: randomUUID(),
      creditId: mismatch.credits[1].id,
      reason: "Wrong currency on evidence entry.",
    });
    const matched = await service.credit(actor, id, {
      ...initial,
      expectedVersion: 4,
      commandId: randomUUID(),
      amountMinor: 6000,
      amountScale: 2,
      externalReference: "credit-balance",
    });
    expect(matched).toMatchObject({
      creditStatus: "MATCHED",
      paidMinor: 10000,
      followUpCredit: false,
    });
    expect(matched.credits[1].reversal).toMatchObject({
      reason: "Wrong currency on evidence entry.",
    });
    const unchanged = await prisma.vendorBill.findUniqueOrThrow({
      where: { id },
      select: { status: true, paidMinor: true },
    });
    expect(unchanged.status).toBe("PAID");
    expect(unchanged.paidMinor?.toString()).toBe("10000");
    expect(await prisma.billPayment.count({ where: { vendorBillId: id } })).toBe(0);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: "purchasing.top-up.credit-reversed" }),
      expect.anything()
    );
  });

  it("uses the last unreversed owner payment date for a confirmed top-up with no batch", async () => {
    const id = await draft();
    await service.confirmPurpose(actor, id, purpose("CREDIT-WITHOUT-BATCH"));
    await prisma.vendorBill.update({
      where: { id },
      data: { status: "PAID", paidCents: 0, paidMinor: "10000", dueCents: 0, dueMinor: "0" },
    });
    expect(await service.financeCreditFollowUp(actor, id)).toBeNull();
    await prisma.billPayment.createMany({
      data: [
        {
          tenantId,
          vendorBillId: id,
          amountCents: 5000,
          currency: "CAD",
          paymentDate: now,
          method: "OTHER",
        },
        {
          tenantId,
          vendorBillId: id,
          amountCents: 5000,
          currency: "CAD",
          paymentDate: new Date("2026-04-06T12:00:00Z"),
          method: "OTHER",
        },
        {
          tenantId,
          vendorBillId: id,
          amountCents: 10000,
          currency: "CAD",
          paymentDate: new Date("2026-04-08T12:00:00Z"),
          method: "OTHER",
          reversedAt: new Date("2026-04-09T12:00:00Z"),
        },
      ],
    });
    const before = await service.financeCreditFollowUp(actor, id);
    expect(before).toMatchObject({ anchor: "2026-04-06", active: true });
    expect(await service.financeCreditFollowUp(otherWorkspace, id)).toBeNull();
    await service.credit(actor, id, {
      action: "RECORD",
      expectedVersion: 1,
      commandId: randomUUID(),
      creditDate: day,
      amountMinor: 10000,
      amountScale: 2,
      currency: "CAD",
      externalReference: "credit-owner-date",
      supportingEvidence: "Synthetic supplier statement.",
    });
    const after = await service.financeCreditFollowUp(actor, id);
    expect(after).toMatchObject({ anchor: "2026-04-06", active: false });
    expect(after?.revision).not.toBe(before?.revision);
    await prisma.billPayment.updateMany({
      where: { vendorBillId: id, reversedAt: null },
      data: { reversedAt: new Date("2026-04-10T12:00:00Z") },
    });
    expect(await service.financeCreditFollowUp(actor, id)).toBeNull();
  });
});
