import { randomUUID } from "node:crypto";
import type { EnvService } from "@corely/config";
import { PrismaExtKvAdapter, PrismaService, PrismaUnitOfWork } from "@corely/data";
import { parseLocalDate } from "@corely/kernel";
import { unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { VendorBillDocumentsAdapter } from "../../documents/infrastructure/prisma/vendor-bill-documents.adapter";
import { FakeObjectStoragePort } from "../../documents/testkit/fakes/fake-object-storage";
import { PrismaIdempotencyStorageAdapter } from "../../../shared/infrastructure/persistence/prisma-idempotency-storage.adapter";
import { VendorBillExportService } from "../application/vendor-bill-export";
import { VendorBillAggregate } from "../domain/vendor-bill.aggregate";
import { PrismaVendorBillRepository } from "../infrastructure/adapters/prisma-vendor-bill-repository.adapter";
import { VendorBillExportStoreAdapter } from "../infrastructure/adapters/vendor-bill-export-store.adapter";

const database = process.env.INVOICE_EMAIL_TEST_DATABASE_URL;
const actor = { tenantId: randomUUID(), workspaceId: randomUUID(), userId: randomUUID() };
const outside = { ...actor, workspaceId: randomUUID() };
const original = Buffer.from("%PDF-1.6 test supplier invoice");
const now = new Date("2026-12-13T10:00:00Z");

describe.skipIf(!database)("supplier invoice ZIP handoff on disposable PostgreSQL", () => {
  let prisma: PrismaService;
  let service: VendorBillExportService;
  let bills: PrismaVendorBillRepository;
  let documents: VendorBillDocumentsAdapter;
  let unitOfWork: PrismaUnitOfWork;
  let bill: VendorBillAggregate;
  const audit = { log: vi.fn(async () => {}) };
  const outbox = { enqueue: vi.fn(async () => {}) };

  beforeAll(async () => {
    const target = new URL(database!);
    if (
      !["127.0.0.1", "localhost"].includes(target.hostname) ||
      !/^\/corely_509_test(?:_\w+)?$/.test(target.pathname)
    ) {
      throw new Error(
        "INVOICE_EMAIL_TEST_DATABASE_URL must point to a local corely_509_test database"
      );
    }
    process.env.DATABASE_URL = database;
    prisma = new PrismaService();
    await prisma.$connect();
    unitOfWork = new PrismaUnitOfWork(prisma);
    bills = new PrismaVendorBillRepository(prisma);
    documents = new VendorBillDocumentsAdapter(prisma, new FakeObjectStoragePort(), {
      STORAGE_KEY_PREFIX: "",
    } as EnvService);
    service = new VendorBillExportService({
      bills,
      documents,
      audit,
      outbox,
      unitOfWork,
      clock: { now: () => now },
      store: new VendorBillExportStoreAdapter(new PrismaExtKvAdapter(prisma)),
      idempotency: new PrismaIdempotencyStorageAdapter(prisma),
    });
    bill = await approvedBill(true);
  });

  async function approvedBill(withOriginal: boolean) {
    const billId = randomUUID();
    const owner = { ...actor, billId };
    const draft = VendorBillAggregate.createDraft({
      ...actor,
      id: billId,
      sourceFilename: "test-invoice.pdf",
      supplierPartyId: null,
      billDate: null,
      dueDate: null,
      currency: null,
      lineItems: [],
      now,
    });
    const staged = withOriginal
      ? await documents.stage(owner, {
          filename: "test-invoice.pdf",
          contentType: "application/pdf",
          bytes: original,
        })
      : null;
    await unitOfWork.withinTransaction(async (tx) => {
      await bills.createOriginalDraft(draft, tx);
      if (staged) {
        await documents.register(owner, staged, tx);
      }
    });
    const loaded = await bills.findById(actor.tenantId, billId, actor.workspaceId);
    if (!loaded) throw new Error("Fixture draft was not created");
    const approvalDate = new Date("2026-12-13T10:01:00Z");
    loaded.updateHeader(
      {
        supplierPartyId: randomUUID(),
        billNumber: "=test",
        billDate: parseLocalDate("2026-12-12"),
        dueDate: parseLocalDate("2026-12-20"),
        currency: "EUR",
      },
      approvalDate
    );
    loaded.replaceLineItems(
      [{ id: randomUUID(), description: "Synthetic item", quantity: 1, unitCostCents: 5000 }],
      approvalDate
    );
    loaded.approve(approvalDate, approvalDate);
    await bills.save(actor.tenantId, loaded);
    return loaded;
  }

  afterAll(async () => {
    if (prisma) {
      const where = { tenantId: actor.tenantId };
      await prisma.file.deleteMany({ where });
      await prisma.document.deleteMany({ where });
      await prisma.vendorBill.deleteMany({ where });
      await prisma.extKv.deleteMany({ where });
      await prisma.idempotencyKey.deleteMany({ where });
      await prisma.onModuleDestroy();
    }
  });

  it("replays stable ZIPs, reports skipped rows, and links a later void to the exported liability", async () => {
    const [first, concurrent] = await Promise.all([
      service.prepare(actor, [bill.id], "initial-a"),
      service.prepare(actor, [bill.id], "initial-b"),
    ]);
    expect(first).toEqual(concurrent);
    expect(outbox.enqueue).toHaveBeenCalledTimes(1);
    const archive = await service.archive(actor, first.id);
    const parts = unzipSync(archive.bytes);
    const manifest = JSON.parse(Buffer.from(parts["manifest.json"]).toString("utf8"));
    expect(manifest.rows).toMatchObject([
      {
        billId: bill.id,
        supplierId: bill.supplierPartyId,
        status: "APPROVED",
        liabilityMinor: 5000,
        dueMinor: 5000,
        replacesRowId: null,
      },
    ]);
    expect(Buffer.from(parts[manifest.originals[0].file])).toEqual(original);
    expect(Buffer.from(parts["bills.csv"]).toString("utf8")).toContain('"\'=test"');
    expect((await service.archive(actor, first.id)).bytes).toEqual(archive.bytes);
    await expect(service.archive(outside, first.id)).rejects.toThrow("batch not found");
    const unknownId = randomUUID();
    const overlapping = await service.prepare(actor, [bill.id, unknownId], "overlapping");
    expect(overlapping.rows).toHaveLength(0);
    expect(overlapping.skipped).toEqual(
      expect.arrayContaining([
        { billId: bill.id, reason: "ALREADY_EXPORTED", batchId: first.id },
        { billId: unknownId, reason: "UNAVAILABLE" },
      ])
    );
    await expect(service.prepare(actor, [unknownId], "initial-a")).rejects.toThrow(
      "different bill selection"
    );

    const current = await bills.findById(actor.tenantId, bill.id, actor.workspaceId);
    if (!current) throw new Error("Fixture bill is missing");
    const voidDate = new Date("2026-12-13T10:02:00Z");
    current.void(voidDate, voidDate);
    await bills.save(actor.tenantId, current);
    const adjustment = await service.prepare(actor, [bill.id], "adjusted");
    expect(adjustment.rows).toMatchObject([
      {
        status: "VOID",
        liabilityMinor: 0,
        dueMinor: 0,
        liabilityChangeMinor: -5000,
        replacesBatchId: first.id,
        replacesRowId: first.rows[0].rowId,
      },
    ]);
    expect(await service.prepare(actor, [bill.id], "initial-a")).toEqual(first);
    expect((await service.archive(actor, first.id)).bytes).toEqual(archive.bytes);
  });

  it("keeps a bill exportable when another original prevents the first ZIP from being generated", async () => {
    const healthy = await approvedBill(true);
    const missing = await approvedBill(false);
    const mixed = await service.prepare(actor, [healthy.id, missing.id], "mixed");
    expect(mixed.rows).toHaveLength(2);
    await expect(service.archive(actor, mixed.id)).rejects.toThrow(
      "A private original is unavailable"
    );

    const recovered = await service.prepare(actor, [healthy.id], "recover-healthy-bill");
    expect(recovered.rows).toMatchObject([{ billId: healthy.id, replacesRowId: null }]);
    await service.archive(actor, recovered.id);
    const replay = await service.prepare(actor, [healthy.id], "already-generated");
    expect(replay.skipped).toEqual([
      { billId: healthy.id, batchId: recovered.id, reason: "ALREADY_EXPORTED" },
    ]);
  });

  it("rebuilds the adjustment when another prepared batch is archived first", async () => {
    const approved = await approvedBill(true);
    const first = await service.prepare(actor, [approved.id], "prepare-approved");
    const posted = await bills.findById(actor.tenantId, approved.id, actor.workspaceId);
    if (!posted) throw new Error("Missing prepared bill");
    const postedAt = new Date("2026-12-13T10:03:00Z");
    posted.setPostedJournalEntry(randomUUID(), postedAt);
    posted.post(postedAt, postedAt);
    await bills.save(actor.tenantId, posted);
    const competing = await service.prepare(actor, [posted.id], "prepare-posted");
    expect(competing.rows).toMatchObject([{ status: "POSTED", replacesRowId: null }]);

    await service.archive(actor, first.id);
    await expect(service.archive(actor, competing.id)).rejects.toThrow("Prepare a new batch");
    const adjusted = await service.prepare(actor, [posted.id], "refresh-posted");
    expect(adjusted.rows).toMatchObject([
      { status: "POSTED", replacesRowId: first.rows[0].rowId, liabilityChangeMinor: 0 },
    ]);
    await service.archive(actor, adjusted.id);
    await expect(service.archive(actor, first.id)).resolves.toHaveProperty("bytes");
  });
});
