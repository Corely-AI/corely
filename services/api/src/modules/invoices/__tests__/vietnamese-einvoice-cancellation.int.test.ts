import { randomUUID } from "node:crypto";
import {
  PrismaAuditAdapter,
  PrismaExtKvAdapter,
  PrismaService,
  PrismaUnitOfWork,
} from "@corely/data";
import { FixedClock, NoopLogger, unwrap } from "@corely/kernel";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { VietnameseEInvoiceProviderResult } from "../application/ports/vietnamese-einvoice-provider.port";
import { VietnameseEInvoiceWorkerService } from "../application/services/vietnamese-einvoice-worker.service";
import { CancelInvoiceUseCase } from "../application/use-cases/cancel-invoice/cancel-invoice.usecase";
import { PrismaInvoiceRepoAdapter } from "../infrastructure/adapters/prisma-invoice-repository.adapter";
import { PrismaVietnameseEInvoiceRecordsAdapter } from "../infrastructure/adapters/prisma-vietnamese-einvoice-records.adapter";

const database = process.env.VIETNAMESE_EINVOICE_TEST_DATABASE_URL;
const now = new Date("2026-11-28T07:00:00Z");
const seller = { name: "Fixture seller", taxCode: "0000000000", address: "Fixture address" };
const buyer = { name: "Fixture buyer", taxCode: "0000000001", address: "Fixture address" };

describe.skipIf(!database)("Vietnamese e-invoice cancellation and claims in PostgreSQL", () => {
  const tenantId = randomUUID();
  const workspaceId = randomUUID();
  const userId = randomUUID();
  const legalEntityId = randomUUID();
  const claimed = { tenantId, workspaceId, invoiceId: randomUUID() };
  const canceled = { tenantId, workspaceId, invoiceId: randomUUID() };
  const accepted = { tenantId, workspaceId, invoiceId: randomUUID() };
  const series = "1C26TXX";
  let prisma: PrismaService;

  beforeAll(async () => {
    const target = new URL(database!);
    if (
      !["127.0.0.1", "localhost"].includes(target.hostname) ||
      target.searchParams.has("host") ||
      target.pathname !== "/corely_vietnam_einvoice_test"
    ) {
      throw new Error("VIETNAMESE_EINVOICE_TEST_DATABASE_URL must be a dedicated local test DB");
    }
    vi.stubEnv("DATABASE_URL", database);
    prisma = new PrismaService();
    await prisma.tenant.create({ data: { id: tenantId, name: "Fixture tenant", slug: tenantId } });
    await prisma.legalEntity.create({
      data: {
        id: legalEntityId,
        tenantId,
        kind: "COMPANY",
        legalName: seller.name,
        countryCode: "VN",
        currency: "VND",
      },
    });
    await prisma.workspace.create({
      data: { id: workspaceId, tenantId, legalEntityId, name: "Fixture workspace" },
    });
  });

  afterAll(async () => {
    try {
      if (prisma) {
        await prisma.extKv.deleteMany({ where: { tenantId } });
        await prisma.auditLog.deleteMany({ where: { tenantId } });
        await prisma.invoice.deleteMany({ where: { tenantId: workspaceId } });
        await prisma.workspace.deleteMany({ where: { tenantId } });
        await prisma.tenant.deleteMany({ where: { id: tenantId } });
      }
    } finally {
      try {
        await prisma?.onModuleDestroy();
      } finally {
        vi.unstubAllEnvs();
      }
    }
  });

  it("keeps ordinary cancellation and the provider claim mutually exclusive", async () => {
    const records = new PrismaVietnameseEInvoiceRecordsAdapter(
      prisma,
      new PrismaExtKvAdapter(prisma)
    );
    const invoices = new PrismaInvoiceRepoAdapter(prisma);
    const unitOfWork = new PrismaUnitOfWork(prisma);
    const audit = new PrismaAuditAdapter(prisma);
    const clock = new FixedClock(now);
    const cancel = new CancelInvoiceUseCase({
      logger: new NoopLogger(),
      invoiceRepo: invoices,
      eInvoices: records,
      clock,
      audit,
      unitOfWork,
    });
    await prisma.invoice.createMany({
      data: [claimed, canceled].map(({ invoiceId }, index) => ({
        id: invoiceId,
        tenantId: workspaceId,
        legalEntityId,
        customerPartyId: "fixture-buyer",
        status: "ISSUED",
        number: `SYNTHETIC-${index + 1}`,
        currency: "VND",
        issuedAt: now,
      })),
    });
    await unitOfWork.withinTransaction(async (tx) => {
      await records.lock(claimed, tx);
      await records.saveSettings(claimed, { enabled: true, legalEntityId, series }, tx);
      for (const owner of [claimed, canceled]) {
        const { invoiceId } = owner;
        await records.save(
          owner,
          {
            status: {
              provider: "MISA_MEINVOICE",
              status: "SUBMITTED",
              invoiceId,
              refId: invoiceId,
              reviewedAt: now.toISOString(),
              submittedAt: now.toISOString(),
            },
            legalEntityId,
            fingerprint: "fixture",
            reviewedBy: userId,
            attemptCount: 0,
            payload: {
              refId: invoiceId,
              issueDate: "2026-11-28",
              series,
              seller,
              buyer,
              paymentMethod: "BANK_TRANSFER",
              subtotal: 100,
              tax: 8,
              total: 108,
              totalAmountInWords: "Fixture",
              lines: [],
            },
          },
          tx
        );
      }
    });

    let started!: () => void;
    let complete!: (result: VietnameseEInvoiceProviderResult) => void;
    const requestStarted = new Promise<void>((resolve) => (started = resolve));
    const providerResult = new Promise<VietnameseEInvoiceProviderResult>(
      (resolve) => (complete = resolve)
    );
    const provider = {
      available: true,
      submit: vi.fn(() => {
        started();
        return providerResult;
      }),
      lookup: vi.fn(),
      downloadXml: vi.fn(),
    };
    const worker = new VietnameseEInvoiceWorkerService(
      invoices,
      records,
      provider,
      { available: () => true },
      { stage: vi.fn(), register: vi.fn(), read: vi.fn() },
      unitOfWork,
      audit,
      clock
    );

    const processing = worker.process(claimed, "submit");
    await Promise.race([requestStarted, processing]);
    try {
      expect(await records.get(claimed)).toMatchObject({ attemptCount: 1 });
      expect(
        await cancel.execute({ invoiceId: claimed.invoiceId }, { ...claimed, userId })
      ).toMatchObject({
        ok: false,
        error: { code: "CONFLICT", message: expect.stringContaining("Reconcile") },
      });
      expect(await prisma.invoice.findUnique({ where: { id: claimed.invoiceId } })).toMatchObject({
        status: "ISSUED",
      });
    } finally {
      complete({ status: "REJECTED", code: "Synthetic rejection" });
      await processing;
    }
    expect(
      unwrap(await cancel.execute({ invoiceId: claimed.invoiceId }, { ...claimed, userId })).invoice
        .status
    ).toBe("CANCELED");
    let reachedLock!: () => void;
    let resumeWorker!: () => void;
    const workerRead = new Promise<void>((resolve) => (reachedLock = resolve));
    const holdWorker = new Promise<void>((resolve) => (resumeWorker = resolve));
    const lock = records.lock.bind(records);
    vi.spyOn(records, "lock").mockImplementationOnce(async (scope, tx) => {
      reachedLock();
      await holdWorker;
      await lock(scope, tx);
    });
    const staleWorker = worker.process(canceled, "submit");
    await workerRead;
    try {
      expect(
        unwrap(await cancel.execute({ invoiceId: canceled.invoiceId }, { ...canceled, userId }))
          .invoice.status
      ).toBe("CANCELED");
    } finally {
      resumeWorker();
    }
    await staleWorker;
    expect(await records.get(canceled)).toMatchObject({ attemptCount: 0 });
    expect(provider.submit).toHaveBeenCalledTimes(1);
    expect(provider.lookup).not.toHaveBeenCalled();
  });

  it("prepares an accepted archived invoice only through the separate replacement action", async () => {
    const records = new PrismaVietnameseEInvoiceRecordsAdapter(
      prisma,
      new PrismaExtKvAdapter(prisma)
    );
    const invoices = new PrismaInvoiceRepoAdapter(prisma);
    const unitOfWork = new PrismaUnitOfWork(prisma);
    const audit = new PrismaAuditAdapter(prisma);
    const reverseSale = vi.fn(async () => {});
    const cancel = new CancelInvoiceUseCase({
      logger: new NoopLogger(),
      invoiceRepo: invoices,
      eInvoices: records,
      clock: new FixedClock(now),
      audit,
      unitOfWork,
      salesLedger: { reverseSale },
    });
    await prisma.invoice.create({
      data: {
        id: accepted.invoiceId,
        tenantId: workspaceId,
        legalEntityId,
        customerPartyId: "fixture-buyer",
        status: "ISSUED",
        number: "SYNTHETIC-ELECTRONIC",
        currency: "VND",
        issuedAt: now,
      },
    });
    const xml = { sha256: "a".repeat(64), sizeBytes: 120, capturedAt: now.toISOString() };
    const authority = {
      transactionId: "FIXTURE",
      authorityCode: "REFERENCE",
      series,
      number: "00000120",
      issueDate: "2026-11-28",
    };
    await unitOfWork.withinTransaction(async (tx) => {
      await records.lock(accepted, tx);
      await records.save(
        accepted,
        {
          status: {
            provider: "MISA_MEINVOICE",
            status: "ACCEPTED",
            invoiceId: accepted.invoiceId,
            refId: accepted.invoiceId,
            reviewedAt: now.toISOString(),
            xml,
            authority,
          },
          legalEntityId,
          fingerprint: "fixture",
          reviewedBy: userId,
          attemptCount: 1,
          payload: {
            refId: accepted.invoiceId,
            issueDate: "2026-11-28",
            series,
            seller,
            buyer,
            paymentMethod: "BANK_TRANSFER",
            subtotal: 100,
            tax: 8,
            total: 108,
            totalAmountInWords: "Fixture",
            lines: [],
          },
        },
        tx
      );
    });

    const ctx = { tenantId, workspaceId, userId };
    const input = { reason: "Replace incorrect buyer details", reversalDate: "2026-11-28" };
    const proof = { legalEntityId, xmlSha256: xml.sha256 };
    const prepare = () =>
      cancel.prepareElectronicReplacement(accepted.invoiceId, input, proof, ctx);

    expect(await cancel.execute({ invoiceId: accepted.invoiceId }, ctx)).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
    await expect(
      cancel.prepareElectronicReplacement(
        accepted.invoiceId,
        input,
        { ...proof, xmlSha256: "b".repeat(64) },
        ctx
      )
    ).rejects.toThrow(/archived XML/);
    vi.spyOn(audit, "log").mockRejectedValueOnce(new Error("Fixture audit unavailable"));
    await expect(prepare()).rejects.toThrow("Fixture audit unavailable");
    expect((await invoices.findById(workspaceId, accepted.invoiceId))?.status).toBe("ISSUED");
    expect((await records.get(accepted))?.replacementPreparation).toBeUndefined();

    const [prepared, concurrentRetry] = await Promise.all([prepare(), prepare()]);
    expect(unwrap(prepared).invoice).toMatchObject({
      status: "CANCELED",
      number: "SYNTHETIC-ELECTRONIC",
    });
    expect(unwrap(concurrentRetry).invoice).toEqual(unwrap(prepared).invoice);
    expect(unwrap(await prepare()).invoice.status).toBe("CANCELED");
    expect(
      await cancel.execute({ invoiceId: accepted.invoiceId, reason: "Soft delete" }, ctx)
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(await records.get(accepted)).toMatchObject({
      status: { status: "ACCEPTED", xml, authority },
      replacementPreparation: { ...input, preparedBy: userId, preparedAt: now.toISOString() },
    });
    await expect(
      cancel.prepareElectronicReplacement(
        accepted.invoiceId,
        { ...input, reason: "Different replacement decision" },
        proof,
        ctx
      )
    ).rejects.toThrow(/different replacement decision/);
    expect(
      await prisma.auditLog.count({
        where: { entityId: accepted.invoiceId, action: "invoice.vn-einvoice.replacement-prepared" },
      })
    ).toBe(1);

    const rejected = { ...accepted, invoiceId: randomUUID() };
    await prisma.invoice.create({
      data: {
        id: rejected.invoiceId,
        tenantId: workspaceId,
        legalEntityId,
        customerPartyId: "fixture-buyer",
        status: "ISSUED",
        sourceType: "invoice_correction",
        sourceId: accepted.invoiceId,
        number: "SYNTHETIC-REPLACEMENT",
        currency: "VND",
        issuedAt: now,
      },
    });
    const original = (await records.get(accepted))!;
    const rejectedRecord = {
      ...original,
      replacementPreparation: undefined,
      status: {
        ...original.status,
        status: "REJECTED" as const,
        invoiceId: rejected.invoiceId,
        refId: rejected.invoiceId,
        originalInvoiceId: accepted.invoiceId,
        authority: undefined,
        xml: undefined,
      },
      payload: {
        ...original.payload,
        refId: rejected.invoiceId,
        replaces: {
          series,
          issueDate: authority.issueDate,
          number: authority.number,
          reason: input.reason,
        },
      },
    };
    const recovery = { ...input, recoverRejected: true } as const;
    const recoveryFor = (actor: string, reversalDate: string, reason = recovery.reason) =>
      cancel.prepareElectronicReplacement(
        rejected.invoiceId,
        { ...recovery, reversalDate, reason },
        { legalEntityId, originalInvoiceId: accepted.invoiceId },
        { ...ctx, userId: actor }
      );

    await unitOfWork.withinTransaction((tx) =>
      records.save(rejected, { ...rejectedRecord, providerNumber: "00000121" }, tx)
    );
    await expect(recoveryFor(userId, input.reversalDate)).rejects.toThrow("definitively rejected");
    expect(await invoices.findById(workspaceId, rejected.invoiceId)).toMatchObject({
      status: "ISSUED",
      releasedRejectedCorrectionAt: null,
    });

    await unitOfWork.withinTransaction((tx) => records.save(rejected, rejectedRecord, tx));
    reverseSale.mockClear();
    const competing = [
      { actor: userId, reversalDate: "2026-11-28" },
      { actor: "second-issuer", reversalDate: "2026-11-29" },
    ];
    const outcomes = await Promise.allSettled(
      competing.map(({ actor, reversalDate }) => recoveryFor(actor, reversalDate))
    );
    const approvedIndex = outcomes.findIndex(({ status }) => status === "fulfilled");
    expect(approvedIndex).not.toBe(-1);
    expect(outcomes[1 - approvedIndex]).toMatchObject({
      status: "rejected",
      reason: expect.objectContaining({
        message: expect.stringContaining("different recovery decision"),
      }),
    });
    const { actor, reversalDate } = competing[approvedIndex];
    expect(unwrap(await recoveryFor(actor, reversalDate)).invoice.status).toBe("CANCELED");
    await expect(recoveryFor(actor, reversalDate, "Different rejection reason")).rejects.toThrow(
      "different recovery decision"
    );
    expect(reverseSale).toHaveBeenCalledTimes(1);
    expect(reverseSale).toHaveBeenCalledWith(
      expect.objectContaining({ id: rejected.invoiceId }),
      expect.objectContaining({ date: reversalDate }),
      expect.objectContaining({ userId: actor }),
      expect.anything()
    );
    expect(await records.get(rejected)).toMatchObject({
      status: { status: "REJECTED", originalInvoiceId: accepted.invoiceId },
      rejectedReplacementRecovery: {
        preparedBy: actor,
        preparedAt: now.toISOString(),
        reversalDate,
        reason: recovery.reason,
      },
    });
    expect(await records.get(accepted)).toEqual(original);
  });
});
