import { PDFDocument } from "pdf-lib";
import { createHash, createHmac, randomUUID } from "node:crypto";
import type { RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import { FinanceRuleOwnerEventType, type PartyDto } from "@corely/contracts";
import type { EnvService } from "@corely/config";
import { parseLocalDate, type AuditPort, type OutboxPort } from "@corely/kernel";
import { PrismaExtKvAdapter, PrismaService, PrismaUnitOfWork } from "@corely/data";
import { isRestrictedDocumentId } from "@corely/domain";
import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { FakeObjectStoragePort } from "../../documents/testkit/fakes/fake-object-storage";
import { VendorBillDocumentsAdapter } from "../../documents/infrastructure/prisma/vendor-bill-documents.adapter";
import { InvoiceEmailWebhookController } from "../adapters/http/invoice-email-webhook.controller";
import { InvoiceEmailIntake } from "../application/invoice-email-intake";
import { UpdateVendorBillUseCase } from "../application/use-cases/update-vendor-bill.usecase";
import type { VendorBillDeps } from "../application/use-cases/purchasing-bill.deps";
import { ApproveVendorBillUseCase } from "../application/use-cases/approve-vendor-bill.usecase";
import { InvoiceEmailSettingsAdapter } from "../infrastructure/adapters/invoice-email-settings.adapter";
import { PrismaVendorBillRepository } from "../infrastructure/adapters/prisma-vendor-bill-repository.adapter";
import { PrismaIdempotencyStorageAdapter } from "../../../shared/infrastructure/persistence/prisma-idempotency-storage.adapter";
import { VendorBillReviewStoreAdapter } from "../infrastructure/adapters/vendor-bill-review-store.adapter";
import { SupplierTopUpStoreAdapter } from "../infrastructure/adapters/supplier-top-up-store.adapter";
import { SupplierTopUps } from "../application/supplier-top-ups";
import { VendorBillReviewService } from "../application/vendor-bill-review";
import { VendorBillAggregate } from "../domain/vendor-bill.aggregate";

const database = process.env.INVOICE_EMAIL_TEST_DATABASE_URL;
const tenantId = randomUUID();
const workspaceId = randomUUID();
const otherWorkspace = randomUUID();
const scope = { tenantId, workspaceId };
const otherScope = { tenantId, workspaceId: otherWorkspace };
const userId = randomUUID();
const supplierId = randomUUID();

describe.skipIf(!database)("incoming invoice email against disposable PostgreSQL", () => {
  const domain = "invoices.example.invalid";
  const signatureKey = Buffer.from("synthetic-webhook-secret");
  const secret = `whsec_${signatureKey.toString("base64")}`;
  const env = {
    INVOICE_EMAIL_DOMAIN: domain,
    INVOICE_EMAIL_RESEND_WEBHOOK_SECRET: secret,
    RESEND_API_KEY: "synthetic-unused",
    STORAGE_KEY_PREFIX: "",
  } as EnvService;

  const pdf = { id: "pdf", filename: "supplier-invoice.pdf", content_type: "application/pdf" };
  const image = { id: "image", filename: "supplier-invoice.png", content_type: "image/png" };
  const inline = { ...image, id: "logo", content_disposition: "inline" };
  const unsupported = { ...pdf, id: "text", content_type: "text/plain" };
  const malformed = { ...pdf, id: "malformed" };
  const download = vi.fn(async (_emailId: string, id: string) => {
    if (id === "image") {
      return Buffer.from("89504e470d0a1a0a0000", "hex");
    }
    return Buffer.from(id === "pdf" ? "%PDF-1.7\n" : "invalid attachment");
  });
  const storage = new FakeObjectStoragePort();
  const clock = { now: () => new Date() };
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const audit = { log: vi.fn<AuditPort["log"]>(async () => {}) };
  const supplierQuery = {
    listSuppliers: vi.fn(async () => ({ suppliers: [] })),
    getSupplierById: vi.fn(async (_tenant: string, id: string) =>
      id === supplierId
        ? ({
            id,
            tenantId,
            kind: "ORGANIZATION",
            displayName: "Example Supplier",
            lifecycleStatus: "ACTIVE",
            roles: ["SUPPLIER"],
            vatId: null,
            notes: null,
            tags: [],
            archivedAt: null,
            createdAt: "2026-11-27T08:00:00.000Z",
            updatedAt: "2026-11-27T08:00:00.000Z",
          } satisfies PartyDto)
        : null
    ),
  };
  let prisma: PrismaService;
  let bills: PrismaVendorBillRepository;
  let intake: InvoiceEmailIntake;
  let webhook: InvoiceEmailWebhookController;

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
    bills = new PrismaVendorBillRepository(prisma);
    intake = new InvoiceEmailIntake({
      bills,
      documents: new VendorBillDocumentsAdapter(prisma, storage, env),
      settings: new InvoiceEmailSettingsAdapter(new PrismaExtKvAdapter(prisma)),
      findActiveTenant: async (id) =>
        [workspaceId, otherWorkspace].includes(id) ? tenantId : null,
      download,
      clock,
      logger,
      unitOfWork: new PrismaUnitOfWork(prisma),
      audit,
      domain,
    });
    webhook = new InvoiceEmailWebhookController(intake, env);
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.file.deleteMany({ where: { tenantId } });
      await prisma.document.deleteMany({ where: { tenantId } });
      await prisma.vendorBill.deleteMany({ where: { tenantId } });
      await prisma.extKv.deleteMany({ where: { tenantId } });
      await prisma.onModuleDestroy();
    }
  });

  const event = (emailId: string, to: string[], attachments: object[]) => ({
    type: "email.received",
    data: { email_id: emailId, to, attachments },
  });

  const deliver = (delivery: ReturnType<typeof event>, valid = true) => {
    const id = randomUUID();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const payload = JSON.stringify(delivery);
    const signature = createHmac("sha256", signatureKey)
      .update(`${id}.${timestamp}.${payload}`)
      .digest("base64");
    const headers: Record<string, string> = {
      "svix-id": id,
      "svix-timestamp": timestamp,
      "svix-signature": `v1,${valid ? signature : "invalid"}`,
    };
    return webhook.receive({
      rawBody: Buffer.from(payload),
      header: (name: string) => headers[name],
    } as RawBodyRequest<Request>);
  };

  it("routes signed mail, retries only missing files, protects originals, and advances an edited draft", async () => {
    const address = `invoice+${workspaceId}@${domain}`;
    const inactive = `invoice+${otherWorkspace}@${domain}`;
    expect(await intake.getSettings(scope)).toEqual({ available: true, enabled: false, address });
    await deliver(event("inactive", [address, inactive], [pdf]));
    expect(download).not.toHaveBeenCalled();
    await intake.setEnabled(scope, userId, true);
    await expect(deliver(event("unsigned", [address], [pdf]), false)).rejects.toMatchObject({
      status: 401,
    });
    expect(download).not.toHaveBeenCalled();

    const delivery = event(
      "mixed",
      [address, inactive, address.toUpperCase()],
      [pdf, image, inline, unsupported, malformed]
    );
    download.mockRejectedValueOnce(new Error("Provider interrupted the download"));
    await expect(deliver(delivery)).rejects.toMatchObject({ status: 503 });
    expect(
      (await bills.list(tenantId, { workspaceId })).items.map((bill) => bill.sourceFilename)
    ).toEqual([image.filename]);
    await Promise.all([deliver(delivery), deliver(delivery)]);
    const list = (await bills.list(tenantId, { workspaceId })).items;
    expect(list.map((bill) => bill.sourceFilename).sort()).toEqual(
      [pdf.filename, image.filename].sort()
    );
    const callsAfterRetry = download.mock.calls.length;
    await deliver(event("mixed", [address], [pdf, image]));
    expect(download.mock.calls.length).toBe(callsAfterRetry);
    expect(storage.objects.size).toBe(2);
    expect(logger.warn).toHaveBeenCalledWith(
      "Invoice email attachment import failed",
      expect.objectContaining({ attachmentId: "pdf" })
    );
    expect(download.mock.calls.map(([, id]) => id)).not.toContain("logo");
    expect(download.mock.calls.map(([, id]) => id)).not.toContain("text");

    const draft = list.find((bill) => bill.sourceFilename === pdf.filename)!;
    expect(draft).toMatchObject({
      status: "DRAFT",
      supplierPartyId: null,
      billDate: null,
      currency: null,
      lineItems: [],
    });
    expect(
      (await bills.list(tenantId, { workspaceId: otherWorkspace, search: pdf.filename })).items
    ).toEqual([]);
    expect(await bills.findById(tenantId, draft.id, otherWorkspace)).toBeNull();
    await expect(intake.original(otherScope, draft.id)).rejects.toThrow(
      "Original invoice not found"
    );
    expect((await intake.original(scope, draft.id)).url).toContain(draft.id);
    const documents = await prisma.document.findMany({ where: { tenantId } });
    expect(documents).toHaveLength(2);
    expect(documents.every(({ id }) => isRestrictedDocumentId(id))).toBe(true);

    const deps: VendorBillDeps = {
      logger,
      repo: bills,
      clock,
      audit,
      unitOfWork: new PrismaUnitOfWork(prisma),
      supplierQuery,
      idGenerator: { newId: randomUUID },
      get settingsRepo(): never {
        throw new Error("Unexpected settings access");
      },
      get mappingRepo(): never {
        throw new Error("Unexpected mapping access");
      },
      get idempotency(): never {
        throw new Error("Unexpected idempotency access");
      },
      get accounting(): never {
        throw new Error("Unexpected accounting operation");
      },
      get ledger(): never {
        throw new Error("Unexpected accounting queries");
      },
    };
    const approve = new ApproveVendorBillUseCase(deps);
    const update = new UpdateVendorBillUseCase(deps);
    const ctx = { ...scope, userId };
    const command = { vendorBillId: draft.id };
    expect(await approve.execute(command, ctx)).toHaveProperty("error");
    const edits = {
      ...command,
      headerPatch: {
        supplierPartyId: supplierId,
        billNumber: "INV-42",
        billDate: "2026-11-27",
        dueDate: "2026-12-11",
        currency: "EUR",
      },
      lineItems: [{ description: "Supplies", quantity: 1, unitCostCents: 2500 }],
    };
    expect(await update.execute(edits, { ...otherScope, userId })).toHaveProperty("error");
    expect(await update.execute(edits, ctx)).toHaveProperty("value.vendorBill.status", "DRAFT");
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "purchasing.bill.original-draft-revised",
        metadata: expect.objectContaining({
          before: expect.objectContaining({ billNumber: null, totalCents: 0 }),
          after: expect.objectContaining({ billNumber: "INV-42", totalCents: 2500 }),
        }),
      }),
      expect.anything()
    );
    expect(await approve.execute(command, ctx)).toHaveProperty(
      "value.vendorBill.status",
      "APPROVED"
    );
    expect(await bills.findById(tenantId, draft.id, workspaceId)).toMatchObject({
      status: "APPROVED",
      billNumber: "INV-42",
    });
    await deliver(delivery);
    expect(await bills.findById(tenantId, draft.id, workspaceId)).toMatchObject({
      status: "APPROVED",
      billNumber: "INV-42",
    });

    await intake.setEnabled(scope, userId, false);
    await deliver(event("disabled", [address], [pdf]));
    expect((await bills.list(tenantId, { workspaceId })).items).toHaveLength(2);
  });

  it("keeps uploaded originals private and reuses a draft after concurrent upload or retry", async () => {
    const actor = { ...scope, userId };
    const file = {
      filename: "invoice.xml",
      contentType: "text/xml",
      bytes: Buffer.from(
        '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"/>'
      ),
    };
    await expect(
      intake.uploadOriginal(actor, { ...file, bytes: Buffer.from("<Invoice>") })
    ).rejects.toThrow("well-formed UTF-8 invoice XML");
    await expect(
      intake.uploadOriginal(actor, { ...file, bytes: Buffer.from("<!DOCTYPE Invoice><Invoice/>") })
    ).rejects.toThrow("well-formed UTF-8 invoice XML");
    await expect(
      intake.uploadOriginal(actor, { ...file, filename: "bad.pdf", contentType: "application/pdf" })
    ).rejects.toThrow("Upload a valid PDF");

    const [{ vendorBill }, replay] = await Promise.all([
      intake.uploadOriginal(actor, file),
      intake.uploadOriginal(actor, file),
    ]);
    expect(replay.vendorBill.id).toBe(vendorBill.id);
    const recoveryKey = createHash("sha256").update(file.bytes).digest("hex");
    await expect(intake.recoverUpload(scope, recoveryKey)).resolves.toEqual({ id: vendorBill.id });
    await expect(intake.recoverUpload(otherScope, recoveryKey)).rejects.toThrow(
      "Supplier upload not found"
    );
    expect(vendorBill).toMatchObject({ status: "DRAFT", sourceFilename: file.filename });
    await expect(intake.original(otherScope, vendorBill.id)).rejects.toThrow(
      "Original invoice not found"
    );
    expect((await intake.original(scope, vendorBill.id)).url).toContain(vendorBill.id);
    const persisted = await prisma.file.findMany({
      where: { tenantId, objectKey: { contains: vendorBill.id } },
    });
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toMatchObject({ contentType: "application/xml", isPublic: false });
    expect(
      audit.log.mock.calls.filter(([entry]) => entry.action === "purchasing.bill.original-uploaded")
    ).toHaveLength(1);
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const pdfBytes = Buffer.from(await pdf.save());
    const pdfSource = await intake.uploadOriginal(actor, {
      filename: "synthetic.pdf",
      contentType: "application/pdf",
      bytes: pdfBytes,
    });
    const pdfKey = createHash("sha256").update(pdfBytes).digest("hex");
    await expect(intake.recoverUpload(scope, pdfKey)).resolves.toEqual({
      id: pdfSource.vendorBill.id,
    });
  });

  it("routes the current bill revision, preserves returns, and serializes decisions and settlement evidence", async () => {
    const reviewerId = randomUUID();
    const newReviewerId = randomUUID();
    const writer = { ...scope, userId };
    const reviewer = { ...scope, userId: reviewerId };
    const newReviewer = { ...scope, userId: newReviewerId };
    const manager = { ...scope, userId: randomUUID(), canManage: true };
    const revoked = new Set<string>();
    const foreign = { ...otherScope, userId };
    const outbox = { enqueue: vi.fn<OutboxPort["enqueue"]>(async () => {}) };
    const unitOfWork = new PrismaUnitOfWork(prisma);
    const extensionStore = new PrismaExtKvAdapter(prisma);
    const service = new VendorBillReviewService({
      bills,
      suppliers: supplierQuery,
      store: new VendorBillReviewStoreAdapter(extensionStore),
      policies: {
        getPolicy: async (_tenant, id) => ({
          id,
          tenantId,
          key: "approval.payables",
          version: 1,
          name: "Bill approval",
          description: null,
          type: "APPROVAL",
          status: "ACTIVE",
          spec: JSON.stringify({
            meta: {
              policy: {
                steps: [
                  {
                    name: "Approve bill",
                    assigneeUserId: id === "replacement-policy" ? newReviewerId : reviewerId,
                  },
                ],
              },
            },
          }),
          createdBy: userId,
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      },
      permissions: {
        execute: async ({ userId: actorId }) => ({
          permissions: { allowAll: !revoked.has(actorId), allowed: [], denied: [] },
        }),
      },
      idempotency: new PrismaIdempotencyStorageAdapter(prisma),
      unitOfWork,
      audit,
      outbox,
      clock,
      topUps: new SupplierTopUps({
        bills,
        suppliers: supplierQuery,
        store: new SupplierTopUpStoreAdapter(extensionStore, prisma),
        unitOfWork,
        audit,
        clock,
      }),
    });
    const draft = VendorBillAggregate.createDraft({
      ...scope,
      id: randomUUID(),
      supplierPartyId: supplierId,
      billNumber: "INV-REVIEW",
      billDate: parseLocalDate("2026-12-10"),
      dueDate: parseLocalDate("2026-12-12"),
      currency: "EUR",
      lineItems: [{ id: randomUUID(), description: "Goods", quantity: 1, unitCostCents: 5000 }],
      now: clock.now(),
    });
    await bills.create(tenantId, draft);
    await service.configure(writer, "approval-fixture");
    await expect(service.assertDirectApprovalAllowed(draft)).rejects.toThrow(
      "workspace review flow"
    );
    await expect(service.view(foreign, draft.id)).rejects.toThrow("Vendor bill not found");
    const billRevision = draft.updatedAt.toISOString();
    const submission = { action: "SUBMIT", billRevision } as const;
    const first = await service.decide(writer, draft.id, submission, "submit-1");
    expect(await service.decide(writer, draft.id, submission, "submit-1")).toEqual(first);
    const returnInput = {
      action: "RETURN",
      billRevision,
      submissionId: first.history[0].submissionId,
      reason: "Check the supplier invoice",
    } as const;
    await expect(service.decide(writer, draft.id, returnInput, "return-other")).rejects.toThrow(
      "assigned reviewer"
    );
    await expect(
      service.decide(
        reviewer,
        draft.id,
        { ...returnInput, billRevision: "2026-12-01T10:00:00.000Z" },
        "return-stale"
      )
    ).rejects.toThrow("bill changed");
    const returned = await service.decide(reviewer, draft.id, returnInput, "return-1");
    expect(returned.history.map(({ action }) => action)).toEqual(["SUBMIT", "RETURN"]);
    const second = await service.decide(writer, draft.id, submission, "submit-2");
    revoked.add(writer.userId);
    revoked.add(reviewerId);
    await service.configure(manager, "replacement-policy");
    const withdraw = {
      action: "WITHDRAW",
      billRevision,
      submissionId: second.history[2].submissionId,
    } as const;
    await expect(service.view(manager, draft.id)).resolves.toMatchObject({
      managerWithdrawal: true,
      actions: ["WITHDRAW"],
    });
    await expect(service.decide(newReviewer, draft.id, withdraw, "withdraw-other")).rejects.toThrow(
      "workspace manager"
    );
    await expect(service.decide(manager, draft.id, withdraw, "withdraw-reason")).rejects.toThrow(
      "Enter a reason"
    );
    await service.decide(
      manager,
      draft.id,
      { ...withdraw, reason: "Original participants left the workspace" },
      "withdraw-manager"
    );
    const reassigned = await service.decide(manager, draft.id, submission, "submit-3");
    expect(reassigned.history.at(-1)).toMatchObject({ reviewerUserId: newReviewerId });
    const approval = {
      action: "APPROVE",
      billRevision,
      submissionId: reassigned.history.at(-1)?.submissionId,
    } as const;
    const decisions = await Promise.allSettled([
      service.decide(newReviewer, draft.id, approval, "approve-1"),
      service.decide(newReviewer, draft.id, approval, "approve-2"),
    ]);
    expect(decisions.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    const approved = await service.view(manager, draft.id);
    expect(approved).toMatchObject({ settlement: "OUTSTANDING", accounted: false });
    expect(approved.history.map(({ action }) => action)).toEqual([
      "SUBMIT",
      "RETURN",
      "SUBMIT",
      "WITHDRAW",
      "SUBMIT",
      "APPROVE",
    ]);
    const scheduled = await service.schedule(
      manager,
      draft.id,
      {
        billRevision: approved.billRevision,
        scheduledDate: "2026-12-14",
        evidenceRef: "External payable 42",
      },
      "schedule-1"
    );
    expect(scheduled).toMatchObject({ settlement: "SCHEDULED_EXTERNALLY", accounted: false });
    const initialSchedule = scheduled.externalSchedule;
    const correction = {
      billRevision: approved.billRevision,
      expectedScheduleRevision: initialSchedule?.revision,
      scheduledDate: "2026-12-15",
      evidenceRef: "External payable 43",
    };
    const competing = await Promise.allSettled([
      service.schedule(manager, draft.id, correction, "schedule-2"),
      service.schedule(
        newReviewer,
        draft.id,
        { ...correction, evidenceRef: "External payable 44" },
        "schedule-3"
      ),
    ]);
    expect(competing.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    const currentSchedule = (await service.view(manager, draft.id)).externalSchedule;
    expect(currentSchedule?.revision).not.toBe(initialSchedule?.revision);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "purchasing.bill.scheduled-externally",
        metadata: expect.objectContaining({
          previousEvidenceRef: "External payable 42",
          evidenceRef: currentSchedule?.evidenceRef,
        }),
      }),
      expect.anything()
    );
    const open = await bills.list(tenantId, {
      workspaceId,
      outstanding: true,
      dueBeforeDate: "2026-12-13",
    });
    expect(open.items.find(({ id }) => id === draft.id)?.totals).toMatchObject({
      paidCents: 0,
      dueCents: 5000,
    });
    const ownerCalls = outbox.enqueue.mock.calls.filter(
      ([event]) => event.eventType === FinanceRuleOwnerEventType
    );
    expect(ownerCalls).toHaveLength(1);
    const [ownerEvent, ownerTransaction] = ownerCalls[0] ?? [];
    expect(ownerEvent).toMatchObject({
      tenantId,
      payload: {
        workspaceId,
        actorUserId: newReviewerId,
        source: { kind: "BILL", id: draft.id },
        event: "APPROVED",
        revision: approved.billRevision,
      },
    });
    expect(Boolean(ownerTransaction)).toBe(true);
  });

  it("reconciles and corrects confirmed payments on an unposted workspace bill", async () => {
    const actor = { ...scope, userId };
    const accounting = mockDeep<PaymentDeps["accounting"]>();
    const safety = mock<NonNullable<PaymentDeps["safety"]>>();
    const outbox = { enqueue: vi.fn<OutboxPort["enqueue"]>(async () => {}) };
    const deps = Object.assign(mock<PaymentDeps>(), {
      logger: new NoopLogger(),
      billRepo: bills,
      paymentRepo: new PrismaBillPaymentRepository(prisma),
      idempotency: new PrismaIdempotencyStorageAdapter(prisma),
      unitOfWork: new PrismaUnitOfWork(prisma),
      idGenerator: { newId: randomUUID },
      accounting,
      safety,
      audit,
      outbox,
      clock,
    });
    const record = new RecordBillPaymentUseCase(deps);
    const reverse = new ReverseBillPaymentUseCase(deps);
    const now = clock.now();
    const bill = VendorBillAggregate.createDraft({
      ...scope,
      id: randomUUID(),
      supplierPartyId: supplierId,
      billNumber: "EXTERNAL-SETTLEMENT",
      billDate: parseLocalDate("2026-12-10"),
      dueDate: parseLocalDate("2026-12-12"),
      currency: "EUR",
      lineItems: [{ id: randomUUID(), description: "Goods", quantity: 1, unitCostCents: 5000 }],
      now,
    });
    bill.approve(now, now);
    await bills.create(tenantId, bill);
    const input = {
      vendorBillId: bill.id,
      amountCents: 2000,
      currency: "EUR",
      paymentDate: "2026-12-12",
      method: "BANK_TRANSFER",
      idempotencyKey: "external-1",
      confirmedExternally: true,
      reference: "Payment 777",
    } as const;
    const partial = unwrap(await record.execute(input, actor)).vendorBill;
    expect(safety.assertClear).toHaveBeenCalledWith(
      { kind: "BILL", id: bill.id },
      scope,
      expect.anything()
    );
    expect(unwrap(await record.execute(input, actor)).vendorBill).toEqual(partial);
    expect(partial).toMatchObject({
      status: "PARTIALLY_PAID",
      totals: { paidCents: 2000, dueCents: 3000 },
      payments: [{ reference: "Payment 777" }],
    });
    expect(outbox.enqueue).not.toHaveBeenCalled();
    const paymentId = partial.payments?.[0]?.id;
    if (!paymentId) throw new Error("Missing external payment");
    expect(
      await record.execute(
        { ...input, amountCents: 4000, reference: "Payment 778", idempotencyKey: "overpayment" },
        actor
      )
    ).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
    const settled = unwrap(
      await record.execute(
        { ...input, amountCents: 3000, reference: "Payment 778", idempotencyKey: "external-2" },
        actor
      )
    ).vendorBill;
    expect(settled).toMatchObject({ status: "PAID", totals: { dueCents: 0 } });
    const [ownerEvent, ownerTransaction] = outbox.enqueue.mock.calls[0] ?? [];
    expect(ownerEvent).toMatchObject({
      tenantId,
      eventType: FinanceRuleOwnerEventType,
      payload: {
        workspaceId,
        actorUserId: userId,
        source: { kind: "BILL", id: bill.id },
        event: "SETTLEMENT_RECORDED",
      },
    });
    expect(Boolean(ownerTransaction)).toBe(true);
    const corrected = unwrap(
      await reverse.execute(
        {
          vendorBillId: bill.id,
          paymentId,
          reason: "Confirmation applied to the wrong bill",
          idempotencyKey: "reverse-external",
        },
        actor
      )
    ).vendorBill;
    expect(corrected).toMatchObject({
      status: "PARTIALLY_PAID",
      totals: { paidCents: 3000, dueCents: 2000 },
    });
    expect(corrected.payments?.find(({ id }) => id === paymentId)?.reversedAt).toBeTruthy();
    expect(accounting.createJournalEntry.execute).not.toHaveBeenCalled();
    expect(accounting.reverseJournalEntry.execute).not.toHaveBeenCalled();
  });
});
import { mock, mockDeep } from "vitest-mock-extended";
import { NoopLogger, unwrap } from "@corely/kernel";
import { RecordBillPaymentUseCase } from "../application/use-cases/record-bill-payment.usecase";
import { ReverseBillPaymentUseCase } from "../application/use-cases/reverse-bill-payment.usecase";
import type { PaymentDeps } from "../application/use-cases/purchasing-payment.deps";
import { PrismaBillPaymentRepository } from "../infrastructure/adapters/prisma-bill-payment-repository.adapter";
