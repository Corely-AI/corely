import {
  GENERATE_RECURRING_PURCHASE_ORDER,
  RecurringOrderEventSchema,
  RecurringPurchaseOrders,
} from "../application/recurring-purchase-orders";
import { RecurringPurchaseOrderStoreAdapter } from "../infrastructure/adapters/recurring-purchase-order-store.adapter";
import { randomUUID } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { SubmitSupplierInvoiceSchema } from "@corely/contracts";
import {
  PrismaAuditAdapter,
  PrismaExtKvAdapter,
  PrismaOutboxAdapter,
  OutboxRepository,
  PrismaService,
  PrismaUnitOfWork,
} from "@corely/data";
import type { OutboxPort, SendEmailRequest } from "@corely/kernel";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import supertest from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import { SupplierInvoiceRequestedHandler } from "../../background/runtime/modules/outbox/supplier-invoice-requested.handler";
import { PublicSupplierInvoiceRequestController } from "../adapters/http/public-supplier-invoice-request.controller";
import {
  SUPPLIER_INVOICE_REQUESTED,
  COMPOSED_SUPPLIER_INVOICE_REQUESTED,
  SUPPLIER_INVOICE_UPLOAD_CLEANUP,
  SUPPLIER_INVOICE_RECEIPT,
  SupplierInvoiceRequests,
} from "../application/supplier-invoice-requests";
import { PrismaSupplierInvoiceRequestRepository } from "../infrastructure/adapters/prisma-supplier-invoice-request.repository";
import { PrismaPurchaseOrderRepository } from "../infrastructure/adapters/prisma-purchase-order-repository.adapter";
import { PrismaSupplierQueryAdapter } from "../infrastructure/adapters/prisma-supplier-query.adapter";
import { PrismaVendorBillRepository } from "../infrastructure/adapters/prisma-vendor-bill-repository.adapter";

const database = process.env.SUPPLIER_INVOICE_TEST_DATABASE_URL;
const tenantId = randomUUID();
const workspaceId = randomUUID();
const supplierPartyId = randomUUID();
const buyer = { tenantId, workspaceId, userId: randomUUID() };
const otherWorkspace = { ...buyer, workspaceId: randomUUID() };
const supplierEmail = "billing@example.invalid";

describe.skipIf(!database)("supplier invoice requests against disposable PostgreSQL", () => {
  let prisma: PrismaService;
  let bills: PrismaVendorBillRepository;
  let requests: SupplierInvoiceRequests;
  let app: INestApplication;
  let now: Date;
  const sendEmail = vi.fn(async (_email: SendEmailRequest) => ({
    provider: "test",
    providerMessageId: "fake-message",
  }));
  const registerOriginal = vi.fn();
  const discardOriginal = vi.fn(async (_owner: { billId: string }, _attemptId: string) => {});

  beforeAll(async () => {
    const target = new URL(database!);
    if (
      !["127.0.0.1", "localhost"].includes(target.hostname) ||
      !/^\/corely_603_test(?:_\w+)?$/.test(target.pathname)
    ) {
      throw new Error(
        "SUPPLIER_INVOICE_TEST_DATABASE_URL must point to a local corely_603_test database"
      );
    }
    process.env.DATABASE_URL = database;
    prisma = new PrismaService();
    await prisma.$connect();
    bills = new PrismaVendorBillRepository(prisma);
    await prisma.party.create({
      data: {
        id: supplierPartyId,
        tenantId,
        displayName: "Example Supplier",
        vatId: "DE123456789",
        roles: { create: { tenantId, role: "SUPPLIER" } },
        addresses: {
          create: {
            tenantId,
            type: "BILLING",
            line1: "12 Example Street",
            line2: "Building B\nFloor 2",
            postalCode: "10115",
            city: "Berlin",
            country: "DE",
          },
        },
        contactPoints: {
          create: { tenantId, type: "EMAIL", value: supplierEmail, isPrimary: true },
        },
      },
    });
    now = new Date();
    const outboxRepository = new OutboxRepository(prisma);
    requests = new SupplierInvoiceRequests({
      requests: new PrismaSupplierInvoiceRequestRepository(prisma),
      suppliers: new PrismaSupplierQueryAdapter(prisma),
      workspaceName: async (scope) =>
        scope.tenantId === tenantId && scope.workspaceId === workspaceId ? "Example Buyer" : null,
      createBill: (bill, tx, details) => bills.createSupplierInvoiceDraft(bill, tx, details),
      latestSubmission: (scope) => bills.findLatestSupplierInvoiceSubmission(scope),
      documents: {
        stage: async (_owner, file, attemptId) => ({
          filename: file.filename,
          contentType: file.contentType,
          sizeBytes: file.bytes.length,
          objectKey: `test-invoice/${attemptId}`,
        }),
        register: registerOriginal,
        discardUnregisteredAttempt: discardOriginal,
      },
      wholeDongForVnd: async (scope) =>
        scope.tenantId === tenantId && scope.workspaceId === workspaceId,
      unitOfWork: new PrismaUnitOfWork(prisma),
      outbox: new PrismaOutboxAdapter(prisma),
      composedDeliveryFailed: ({ tenantId, deliveryId }, tx) =>
        outboxRepository.hasFailedEvent(
          {
            tenantId,
            eventType: COMPOSED_SUPPLIER_INVOICE_REQUESTED,
            correlationId: deliveryId,
          },
          tx
        ),
      audit: new PrismaAuditAdapter(prisma),
      clock: { now: () => now },
      signingSecret: "test-signing-key",
      backofficeUrl: "https://backoffice.example.invalid",
    });
    const module = await Test.createTestingModule({
      controllers: [PublicSupplierInvoiceRequestController],
      providers: [{ provide: SupplierInvoiceRequests, useValue: requests }],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalFilters(new ProblemDetailsExceptionFilter());
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    if (prisma) {
      await prisma.supplierInvoiceRequest.deleteMany({ where: { tenantId } });
      await prisma.vendorBill.deleteMany({ where: { tenantId } });
      await prisma.purchaseOrder.deleteMany({ where: { tenantId } });
      await prisma.party.deleteMany({ where: { tenantId } });
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.onModuleDestroy();
    }
  });

  const submitMultipart = (input: unknown) =>
    supertest(app.getHttpServer())
      .post("/public/supplier-invoice-requests/submit")
      .field("invoice", JSON.stringify(input));

  async function createOrder(
    status: "APPROVED" | "DRAFT" = "APPROVED",
    currency = "EUR",
    unitCostCents = 2500,
    quantity = 2
  ) {
    const id = randomUUID();
    const totalCents = quantity * unitCostCents;
    return prisma.purchaseOrder.create({
      data: {
        id,
        tenantId,
        supplierPartyId,
        poNumber: `PO-${id.slice(0, 8)}`,
        status,
        currency,
        subtotalCents: totalCents,
        taxCents: 0,
        totalCents,
        lines: { create: [{ description: "Service", quantity, unitCostCents, sortOrder: 0 }] },
      },
    });
  }

  async function eventFor(orderId: string) {
    const request = await prisma.supplierInvoiceRequest.findUniqueOrThrow({
      where: { purchaseOrderId: orderId },
    });
    const records = await prisma.outboxEvent.findMany({
      where: {
        tenantId,
        eventType: { in: [SUPPLIER_INVOICE_REQUESTED, COMPOSED_SUPPLIER_INVOICE_REQUESTED] },
      },
    });
    const events = records.map((event) => ({
      ...event,
      tenantId,
      payload: JSON.parse(event.payloadJson),
    }));
    const current = events.filter((event) => event.payload.deliveryId === request.deliveryId);
    expect(current).toHaveLength(1);
    expect(current[0].payload).toEqual({ requestId: request.id, deliveryId: request.deliveryId });
    return current[0];
  }

  const latestToken = () => {
    const link = sendEmail.mock.lastCall?.[0].text?.match(/^https:.+$/m)?.[0];
    return new URL(link!).hash.slice(1);
  };

  const invoice = (token: string, billNumber: string) =>
    SubmitSupplierInvoiceSchema.parse({
      token,
      billNumber,
      billDate: "2026-12-02",
      dueDate: "2027-01-02",
      lineItems: [{ description: "Service", quantity: 2, unitCostCents: 2500 }],
    });

  it("serializes recurring drafts in PostgreSQL and keeps invitations and reminders workspace-scoped", async () => {
    const orders = new PrismaPurchaseOrderRepository(prisma);
    const unitOfWork = new PrismaUnitOfWork(prisma);
    const outbox = { enqueue: vi.fn<OutboxPort["enqueue"]>() };
    const recurring = new RecurringPurchaseOrders({
      store: new RecurringPurchaseOrderStoreAdapter(new PrismaExtKvAdapter(prisma), prisma),
      orders,
      suppliers: new PrismaSupplierQueryAdapter(prisma),
      requests,
      canRun: async () => true,
      unitOfWork,
      outbox,
      audit: { log: vi.fn() },
      clock: { now: () => new Date("2026-02-01T12:00:00Z") },
    });
    const settings = {
      name: "Synthetic maintenance",
      supplierPartyId,
      startDate: "2026-02-01",
      endDate: null,
      frequency: "MONTHLY" as const,
      timeZone: "UTC",
      dueDays: 2,
      currency: "EUR",
      priceToleranceMinor: 5,
      lines: [
        { description: "Variable services", quantity: 1, expectedUnitPriceMinor: null },
        { description: "Included services", quantity: 1, expectedUnitPriceMinor: 0 },
      ],
      reminder: null,
    };
    const schedule = await recurring.save(buyer, null, { settings, commandId: randomUUID() });
    const event = RecurringOrderEventSchema.parse(
      outbox.enqueue.mock.calls.find(
        ([row]) => row.eventType === GENERATE_RECURRING_PURCHASE_ORDER
      )?.[0].payload
    );
    await Promise.all([recurring.generate(tenantId, event), recurring.generate(tenantId, event)]);
    const orderId = (await recurring.list(buyer)).find(({ id }) => id === schedule.id)?.lastOrderId;
    expect(orderId).toBeTruthy();
    expect((await recurring.list(otherWorkspace)).some(({ id }) => id === schedule.id)).toBe(false);
    expect(await orders.findById(tenantId, orderId!, otherWorkspace.workspaceId)).toBeNull();
    expect(
      (await orders.findById(tenantId, orderId!, workspaceId))?.lineItems.map((line) => [
        line.unitCostCents,
        line.unitPriceUnset,
      ])
    ).toEqual([
      [0, true],
      [0, false],
    ]);
    expect(
      await prisma.purchaseOrder.count({
        where: { tenantId, workspaceId, orderDate: new Date("2026-02-01") },
      })
    ).toBe(1);
    await expect(requests.status(otherWorkspace, orderId!)).rejects.toThrow("not found");
    await expect(requests.request(buyer, orderId!)).rejects.toThrow("Approve the purchase order");
    await prisma.purchaseOrder.update({ where: { id: orderId! }, data: { status: "APPROVED" } });
    sendEmail.mockClear();
    const sender = { sendEmail };
    const scheduledReminder = (scope: typeof buyer, recipient = supplierEmail) =>
      unitOfWork.withinTransaction((tx) =>
        requests.deliverScheduledReminder(
          scope,
          orderId!,
          recipient,
          `schedule-test/${orderId}`,
          sender,
          tx
        )
      );
    expect(await scheduledReminder(buyer)).toBe("WAIT");
    expect(await scheduledReminder(otherWorkspace)).toBe("STOP");
    await requests.request(buyer, orderId!);
    const request = await prisma.supplierInvoiceRequest.findUniqueOrThrow({
      where: { purchaseOrderId: orderId! },
    });
    await requests.deliver(
      tenantId,
      { requestId: request.id, deliveryId: request.deliveryId },
      sender
    );
    expect(await scheduledReminder(buyer)).toBe("SENT");
    expect(sendEmail).toHaveBeenLastCalledWith(
      expect.objectContaining({
        to: [supplierEmail],
        idempotencyKey: `schedule-test/${orderId}`,
      })
    );
    expect(await scheduledReminder(buyer, "old@example.invalid")).toBe("STOP");
    await prisma.purchaseOrder.update({ where: { id: orderId! }, data: { status: "CANCELED" } });
    expect(await scheduledReminder(buyer)).toBe("STOP");
  });

  it("keeps composed requests on the evidence-collecting form when an older client retries", async () => {
    const order = await createOrder();
    const email = {
      recipient: supplierEmail,
      subject: "Development invoice",
      message: "Please include your payment instructions.",
    };
    await requests.request(buyer, order.id, email);
    const event = await eventFor(order.id);
    const handler = new SupplierInvoiceRequestedHandler(requests, { sendEmail }).composedHandler();
    expect(event.eventType).toBe(handler.eventType);
    await expect(
      requests.request(buyer, order.id, { ...email, subject: "Different subject" })
    ).rejects.toThrow("Another invoice request");
    await prisma.outboxEvent.update({
      where: { id: event.id },
      data: { status: "FAILED", lastError: "NO_HANDLER" },
    });
    expect((await requests.status(buyer, order.id)).request?.state).toBe("DELIVERY_RETRY");
    await expect(requests.request(buyer, order.id)).rejects.toThrow("Use the invoice request form");
    await expect(
      prisma.supplierInvoiceRequest.update({
        where: { purchaseOrderId: order.id },
        data: { recipient: "replacement@example.com", deliveryId: randomUUID() },
      })
    ).rejects.toThrow("SupplierInvoiceRequest_confirmed_delivery_required");
    expect(
      await prisma.supplierInvoiceRequest.findUnique({
        where: { purchaseOrderId: order.id },
      })
    ).toMatchObject({ emailSubject: email.subject, deliveryId: event.payload.deliveryId });
    await requests.request(buyer, order.id, email);
    const retry = await eventFor(order.id);
    expect(retry.payload.deliveryId).not.toBe(event.payload.deliveryId);
    await handler.handle(retry);
    expect(sendEmail.mock.lastCall?.[0]).toMatchObject({
      to: [email.recipient],
      subject: email.subject,
      text: expect.stringContaining(email.message),
    });
  });

  it("saves editable billing details, a local bank account, and the original exactly once", async () => {
    const order = await createOrder();
    const subject = "Custom invoice invitation";
    await requests.request(buyer, order.id, {
      recipient: supplierEmail,
      subject,
      message: "Please submit the development invoice.",
    });
    await requests.deliver(tenantId, (await eventFor(order.id)).payload, { sendEmail });
    expect(sendEmail.mock.lastCall?.[0]).toMatchObject({
      subject,
      fromName: "Example Buyer via Corely",
      text: expect.stringContaining("Please submit the development invoice."),
    });
    const token = latestToken();
    expect(await requests.review(token)).toMatchObject({
      supplierName: "Example Supplier",
      billingEmail: supplierEmail,
      billingAddress: "12 Example Street, Building B Floor 2, 10115 Berlin, DE",
      vatId: "DE123456789",
    });
    const oldDraft = await prisma.vendorBill.create({
      data: {
        tenantId,
        workspaceId,
        subtotalCents: 0,
        taxCents: 0,
        totalCents: 0,
        paidCents: 0,
        dueCents: 0,
      },
    });
    await expect(
      prisma.supplierInvoiceRequest.update({
        where: { purchaseOrderId: order.id },
        data: { vendorBillId: oldDraft.id },
      })
    ).rejects.toThrow("SupplierInvoiceRequest_complete_submission_required");
    const base = invoice(token, `INV-${order.id}`);
    const details = {
      legalName: "Example Supplier",
      billingAddress: "1 Test Street",
      billingEmail: "accounts@example.invalid",
      declaredVatCents: 500,
      payment: {
        method: "LOCAL",
        bankCountry: "United States",
        accountHolder: "Example Supplier",
        accountNumber: "00001234",
        routingCode: "LOCAL-TEST",
      },
    };
    const input = SubmitSupplierInvoiceSchema.parse({
      ...base,
      details,
      bankName: " Example Bank ",
      notes: "Development <December>",
    });
    await expect(requests.submit(base)).rejects.toThrow(
      "Enter the supplier billing and payment details"
    );
    const invalidDate = await submitMultipart({ ...input, dueDate: "2026-01-01" }).expect(400);
    expect(invalidDate.body).toMatchObject({
      validationErrors: [{ members: ["dueDate"] }],
    });
    const invalidFile = await submitMultipart(input)
      .attach("file", Buffer.from("Not a PDF"), {
        filename: "invalid.pdf",
        contentType: "application/pdf",
      })
      .expect(400);
    expect(invalidFile.body).toMatchObject({
      code: "originalFormat",
      validationErrors: [
        { members: ["file"], message: expect.stringContaining("Upload a valid PDF") },
      ],
    });
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const original = {
      filename: "development.pdf",
      contentType: "application/pdf",
      bytes: Buffer.from(await pdf.save()),
    };
    registerOriginal.mockClear();
    discardOriginal.mockClear();
    const differentInput = SubmitSupplierInvoiceSchema.parse({
      ...input,
      details: { ...details, payment: { ...details.payment, accountNumber: "98765432" } },
    });
    const competing = await Promise.all([
      requests.submit(input, original),
      requests.submit(differentInput, { ...original, filename: "different.pdf" }),
    ]);
    expect(competing).toContainEqual({ submitted: true });
    expect(competing).toContainEqual({ submitted: true, alreadySubmitted: true });
    const firstWon = !competing[0].alreadySubmitted;
    const acceptedInput = firstWon ? input : differentInput;
    const acceptedOriginal = firstWon ? original : { ...original, filename: "different.pdf" };
    await expect(requests.submit(acceptedInput, acceptedOriginal)).resolves.toEqual({
      submitted: true,
    });
    const { request } = await requests.status(buyer, order.id);
    const bill = await bills.findById(tenantId, request!.vendorBillId!, workspaceId);
    expect(bill?.sourceFilename).toBe(acceptedOriginal.filename);
    expect(bill?.supplierInvoiceOrigin).toEqual({ supplierPartyId, purchaseOrderId: order.id });
    expect(() => bill!.updateHeader({ supplierPartyId: "different-supplier" }, now)).toThrow(
      "must stay linked to its supplier and purchase order"
    );
    expect(() => bill!.updateHeader({ purchaseOrderId: null }, now)).toThrow(
      "must stay linked to its supplier and purchase order"
    );
    await expect(
      prisma.vendorBill.update({
        where: { id: bill!.id },
        data: { supplierPartyId: "different-supplier" },
      })
    ).rejects.toThrow("must stay linked to its supplier and purchase order");
    expect(await bills.findSupplierInvoiceDetails(tenantId, workspaceId, bill!.id)).toEqual({
      details: acceptedInput.details,
      bankName: "Example Bank",
      supplierPartyId,
      currency: "EUR",
      netCents: 5000,
    });
    expect(
      await bills.findSupplierInvoiceDetails(tenantId, otherWorkspace.workspaceId, bill!.id)
    ).toBeUndefined();
    expect(registerOriginal).toHaveBeenCalledTimes(1);
    const receiptEvents = await prisma.outboxEvent.findMany({
      where: { tenantId, eventType: SUPPLIER_INVOICE_RECEIPT, correlationId: bill!.id },
    });
    expect(receiptEvents).toHaveLength(1);
    const receipt = new SupplierInvoiceRequestedHandler(requests, { sendEmail }).receiptHandler();
    const [receiptEvent] = receiptEvents;
    const emailCount = sendEmail.mock.calls.length;
    const payload = JSON.parse(receiptEvent.payloadJson);
    await receipt.handle({ ...receiptEvent, tenantId: randomUUID(), payload });
    await expect(
      receipt.handle({ ...receiptEvent, tenantId, payload, createdAt: new Date(0) })
    ).rejects.toMatchObject({ retryable: false });
    expect(sendEmail).toHaveBeenCalledTimes(emailCount);
    await prisma.outboxEvent.update({
      where: { id: receiptEvent.id },
      data: { status: "FAILED", lastError: "NO_HANDLER", attempts: 1 },
    });
    const repo = new OutboxRepository(prisma);
    const claimed = await repo.claimPending({
      limit: 30,
      workerId: "receipt-compatible-worker",
      leaseDurationMs: 1000,
      recoverUnhandledEventTypes: [receipt.eventType],
    });
    expect(claimed.find(({ id }) => id === receiptEvent.id)).toMatchObject({
      status: "PROCESSING",
      attempts: 0,
    });
    await receipt.handle({ ...receiptEvent, tenantId, payload });
    await repo.markSent(receiptEvent.id, "receipt-compatible-worker");
    expect(sendEmail).toHaveBeenLastCalledWith({
      tenantId,
      fromName: "Example Buyer via Corely",
      to: [supplierEmail],
      subject: "Invoice submission received",
      idempotencyKey: `supplier-invoice-receipt-${bill!.id}`,
      text: expect.stringContaining(acceptedOriginal.filename),
      html: expect.stringContaining("Development &lt;December&gt;"),
    });
    const email = sendEmail.mock.lastCall![0];
    expect(email.text).toContain(acceptedInput.billNumber);
    expect(email.text).toMatch(/Submitted total: EUR\s55\.00/);
    expect(email.text).toContain(acceptedInput.details!.billingEmail);
    expect(email.text).not.toContain(token);
    expect(email.html).toContain("<table");
    expect(email.html).toContain(firstWon ? "Ending in 1234" : "Ending in 5432");
    expect(email.html).not.toContain(firstWon ? "00001234" : "98765432");
    expect(discardOriginal).toHaveBeenCalledTimes(2);
    expect(discardOriginal.mock.calls[0][1]).not.toBe(discardOriginal.mock.calls[1][1]);
    const cleanupEvents = await prisma.outboxEvent.findMany({
      where: { tenantId, eventType: SUPPLIER_INVOICE_UPLOAD_CLEANUP },
    });
    expect(cleanupEvents).toHaveLength(2);
    const cleanup = new SupplierInvoiceRequestedHandler(requests, {
      sendEmail,
    }).uploadCleanupHandler();
    for (const event of cleanupEvents) {
      expect(event.availableAt.getTime()).toBe(now.getTime() + 24 * 60 * 60 * 1_000);
      await cleanup.handle({ ...event, tenantId, payload: JSON.parse(event.payloadJson) });
      expect(discardOriginal).toHaveBeenLastCalledWith(
        { tenantId, workspaceId, billId: bill!.id },
        event.correlationId
      );
    }
  });

  it("sends a zero-total order and accepts the supplier's own priced invoice item", async () => {
    const orders = new PrismaPurchaseOrderRepository(prisma);
    const record = await createOrder("DRAFT", "EUR", 0, 1);
    const order = await orders.findById(tenantId, record.id);
    order!.replaceLineItems(
      order!.lineItems.map((line) => ({ ...line, description: "", unitPriceUnset: true })),
      now
    );
    expect(order!.totals.totalCents).toBe(0);
    order!.approve(record.poNumber!, now, now);
    await orders.save(tenantId, order!);
    await requests.request(buyer, record.id, {
      recipient: supplierEmail,
      subject: "Enter your own invoice items",
      message: "Add the items and prices for your invoice.",
    });
    const handler = new SupplierInvoiceRequestedHandler(requests, { sendEmail });
    await handler.composedHandler().handle(await eventFor(record.id));
    const token = latestToken();
    expect(await requests.review(token)).toMatchObject({
      submitted: false,
      currency: "EUR",
      lineItems: [{ description: "", unitCostCents: 0, unitPriceUnset: true }],
    });

    const pdf = await PDFDocument.create();
    pdf.addPage();
    await expect(
      requests.submit(
        SubmitSupplierInvoiceSchema.parse({
          ...invoice(token, "TEST-ZERO-ORDER"),
          details: {
            legalName: "Example Supplier",
            billingAddress: "1 Test Street",
            billingEmail: supplierEmail,
            payment: { method: "OTHER", instructions: "Test only" },
          },
          lineItems: [
            { description: "Supplier-entered service", quantity: 2, unitCostCents: 1250 },
          ],
        }),
        {
          filename: "zero-order-test.pdf",
          contentType: "application/pdf",
          bytes: Buffer.from(await pdf.save()),
        }
      )
    ).resolves.toEqual({ submitted: true });

    const { request } = await requests.status(buyer, record.id);
    const bill = await bills.findById(tenantId, request!.vendorBillId!, workspaceId);
    expect(bill).toMatchObject({
      lineItems: [{ description: "Supplier-entered service", quantity: 2, unitCostCents: 1250 }],
      totals: { totalCents: 2500 },
    });
  });

  it("queues one email and turns concurrent submissions into one workspace-scoped draft", async () => {
    sendEmail.mockClear();
    const order = await createOrder();
    const first = await Promise.all([
      requests.request(buyer, order.id),
      requests.request(buyer, order.id),
    ]);
    expect(first[0]).toEqual(first[1]);
    expect(first[0].request?.state).toBe("QUEUED");
    expect(await requests.status(otherWorkspace, order.id)).toEqual({
      request: null,
      supplierEmail: null,
      canRequest: false,
    });
    await expect(requests.request(otherWorkspace, order.id)).rejects.toMatchObject({ status: 409 });
    await expect(
      requests.status({ ...buyer, tenantId: randomUUID() }, order.id)
    ).rejects.toMatchObject({
      status: 404,
    });

    const event = await eventFor(order.id);
    const handler = new SupplierInvoiceRequestedHandler(requests, { sendEmail });
    await handler.handle({ ...event, tenantId: randomUUID() });
    expect(sendEmail).not.toHaveBeenCalled();
    await handler.handle(event);
    await handler.handle(event);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.lastCall?.[0]).toMatchObject({
      to: [supplierEmail],
      idempotencyKey: event.payload.deliveryId,
    });
    expect((await requests.status(buyer, order.id)).request?.state).toBe("SENT");

    const token = latestToken();
    await expect(requests.review(token.slice(0, -1) + "!")).rejects.toMatchObject({ status: 404 });
    await prisma.purchaseOrderLine.createMany({
      data: [
        {
          purchaseOrderId: order.id,
          description: "Included",
          quantity: 1,
          unitCostCents: 0,
          sortOrder: 1,
        },
        {
          purchaseOrderId: order.id,
          description: "Price to be supplied",
          quantity: 1,
          unitCostCents: 0,
          unitPriceUnset: true,
          sortOrder: 2,
        },
      ],
    });
    expect(await requests.review(token)).toMatchObject({
      submitted: false,
      buyerName: "Example Buyer",
      supplierName: "Example Supplier",
      orderReference: order.poNumber,
      currency: "EUR",
      lineItems: [
        { description: "Service", quantity: 2, unitCostCents: 2500 },
        { description: "Included", quantity: 1, unitCostCents: 0 },
        {
          description: "Price to be supplied",
          quantity: 1,
          unitCostCents: 0,
          unitPriceUnset: true,
        },
      ],
    });

    const input = invoice(token, "INVOICE-603-1");
    expect(await Promise.all([requests.submit(input), requests.submit(input)])).toEqual([
      { submitted: true },
      { submitted: true },
    ]);
    expect(await requests.review(token)).toEqual({ submitted: true });
    const status = await requests.status(buyer, order.id);
    expect(status.request?.state).toBe("SUBMITTED");
    const bill = await bills.findById(tenantId, status.request!.vendorBillId!, workspaceId);
    expect(bill).toMatchObject({
      workspaceId,
      supplierPartyId,
      purchaseOrderId: order.id,
      status: "DRAFT",
      currency: "EUR",
      billNumber: input.billNumber,
      totals: { totalCents: 5000 },
    });
    expect(await bills.findById(tenantId, bill!.id, otherWorkspace.workspaceId)).toBeNull();
    expect(await prisma.vendorBill.count({ where: { tenantId, purchaseOrderId: order.id } })).toBe(
      1
    );
  });

  it("stores whole dong for exactly convertible VND supplier drafts", async () => {
    const order = await createOrder("APPROVED", "VND");
    await requests.request(buyer, order.id);
    const handler = new SupplierInvoiceRequestedHandler(requests, { sendEmail });
    await handler.handle(await eventFor(order.id));
    const input = invoice(latestToken(), "INVOICE-603-VND");
    await expect(requests.submit(input)).resolves.toEqual({ submitted: true });
    const status = await requests.status(buyer, order.id);
    expect(
      await bills.findById(tenantId, status.request!.vendorBillId!, workspaceId)
    ).toMatchObject({
      currency: "VND",
      amountScale: 0,
      totals: { totalCents: 50 },
      lineItems: [{ unitCostCents: 25 }],
    });
  });

  it.each([
    { currency: "VND", unitCostCents: 2_500_000_000, amountScale: 0 },
    { currency: "VND", unitCostCents: 1_900_000_000, amountScale: 0 },
    { currency: "VND", unitCostCents: 2_500_000_001, amountScale: null },
    { currency: "EUR", unitCostCents: 2_500_000_000, amountScale: null },
  ])(
    "applies the $currency limit to $unitCostCents and supports submissions without an original",
    async ({ currency, unitCostCents, amountScale }) => {
      const order = await createOrder("APPROVED", currency);
      await requests.request(buyer, order.id, {
        recipient: supplierEmail,
        subject: "Large invoice",
        message: "Please submit your invoice.",
      });
      await requests.deliver(tenantId, (await eventFor(order.id)).payload, { sendEmail });
      const input = SubmitSupplierInvoiceSchema.parse({
        ...invoice(latestToken(), `LARGE-${currency}-${unitCostCents}`),
        details: {
          legalName: "Example Supplier",
          billingAddress: "1 Test Street",
          billingEmail: supplierEmail,
          declaredVatCents: 250_000_000,
          payment: { method: "OTHER", instructions: "Contact accounts payable." },
        },
        lineItems: [{ description: "Service", quantity: 1, unitCostCents }],
      });

      if (currency === "EUR") {
        const rejectedPrice = await submitMultipart(input).expect(400);
        expect(rejectedPrice.body).toMatchObject({
          code: "amountLimit",
          validationErrors: [{ members: ["lineItems", "0", "unitCostCents"] }],
        });
        const rejectedTotal = await submitMultipart({
          ...input,
          lineItems: [{ description: "Service", quantity: 1, unitCostCents: 1_900_000_000 }],
        }).expect(400);
        expect(rejectedTotal.body).toMatchObject({ code: "totalLimit" });
        expect((await requests.status(buyer, order.id)).request?.vendorBillId).toBeNull();
        return;
      }

      const previousWideWrites = process.env.CORELY_ENABLE_WIDE_MONEY;
      try {
        vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "false");
        if (amountScale === null) {
          await expect(requests.submit(input)).rejects.toMatchObject({
            code: "wideMoneyUnavailable",
          });
          vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", "true");
        }
        await submitMultipart(input).expect(201, { submitted: true });
        await submitMultipart(input).expect(201, { submitted: true });
      } finally {
        vi.stubEnv("CORELY_ENABLE_WIDE_MONEY", previousWideWrites);
      }
      const request = await prisma.supplierInvoiceRequest.findUniqueOrThrow({
        where: { purchaseOrderId: order.id },
      });
      expect(request.completedWithOriginal).toBe(false);
      const storedAmount = amountScale === 0 ? unitCostCents / 100 : unitCostCents;
      expect(await bills.findById(tenantId, request.vendorBillId!, workspaceId)).toMatchObject({
        currency: "VND",
        amountScale,
        totals: { totalCents: storedAmount },
        lineItems: [{ unitCostCents: storedAmount }],
      });
      expect(
        await bills.findSupplierInvoiceDetails(tenantId, workspaceId, request.vendorBillId!)
      ).toMatchObject({ netCents: unitCostCents, details: { declaredVatCents: 250_000_000 } });
    }
  );

  it("preserves fractional dong unit prices and the order link on verified VND drafts", async () => {
    const order = await createOrder("APPROVED", "VND", 10_001, 1);
    await requests.request(buyer, order.id);
    const handler = new SupplierInvoiceRequestedHandler(requests, { sendEmail });
    await handler.handle(await eventFor(order.id));

    const token = latestToken();
    const review = await requests.review(token);
    const submittedLines = [
      { description: "Service", quantity: 1, unitCostCents: 10_001 },
      { description: "Delivery", quantity: 1, unitCostCents: 2_500 },
    ];
    expect(review).toMatchObject({
      submitted: false,
      currency: "VND",
      lineItems: submittedLines.slice(0, 1),
    });
    const input = {
      ...invoice(token, "INVOICE-603-FRACTIONAL-VND"),
      notes: "Supplier invoice evidence reference",
      lineItems: submittedLines,
    };
    expect(await Promise.all([requests.submit(input), requests.submit(input)])).toEqual([
      { submitted: true },
      { submitted: true },
    ]);
    const status = await requests.status(buyer, order.id);
    expect(status.request?.state).toBe("SUBMITTED");
    expect(
      await bills.findById(tenantId, status.request!.vendorBillId!, workspaceId)
    ).toMatchObject({
      purchaseOrderId: order.id,
      status: "DRAFT",
      currency: "VND",
      amountScale: null,
      billNumber: input.billNumber,
      notes: input.notes,
      totals: { totalCents: 12_501, taxCents: 0 },
      lineItems: submittedLines,
    });
    expect(await prisma.vendorBill.count({ where: { tenantId, purchaseOrderId: order.id } })).toBe(
      1
    );
  });

  it("records delivery failure, rotates the link on retry, expires links and rejects canceled orders", async () => {
    sendEmail.mockClear();
    const order = await createOrder();
    const handler = new SupplierInvoiceRequestedHandler(requests, { sendEmail });
    await requests.request(buyer, order.id);
    const firstEvent = await eventFor(order.id);
    sendEmail.mockRejectedValueOnce(new Error("synthetic transport failure"));
    await expect(handler.handle(firstEvent)).rejects.toThrow("delivery failed");
    const failedToken = latestToken();
    expect((await requests.status(buyer, order.id)).request?.state).toBe("DELIVERY_RETRY");

    await requests.request(buyer, order.id);
    const secondEvent = await eventFor(order.id);
    await handler.handle(firstEvent);
    await handler.handle(secondEvent);
    expect(sendEmail).toHaveBeenCalledTimes(2);
    await expect(requests.review(failedToken)).rejects.toMatchObject({ status: 404 });
    const token = latestToken();

    const otherOrder = await createOrder();
    await requests.request(buyer, otherOrder.id);
    await handler.handle(await eventFor(otherOrder.id));
    await requests.submit(invoice(latestToken(), "INVOICE-603-2"));
    const duplicate = invoice(token, "INVOICE-603-2");
    await expect(requests.submit(duplicate)).rejects.toMatchObject({ status: 409 });
    expect((await requests.status(buyer, order.id)).request?.state).toBe("SENT");

    const priorTime = now;
    now = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000);
    await expect(requests.review(token)).rejects.toMatchObject({ status: 404 });
    expect((await requests.status(buyer, order.id)).request?.state).toBe("EXPIRED");
    now = priorTime;

    await prisma.purchaseOrder.update({ where: { id: order.id }, data: { status: "CANCELED" } });
    expect((await requests.status(buyer, order.id)).request?.state).toBe("CANCELED");
    await expect(requests.submit(invoice(token, "CANCELED"))).rejects.toMatchObject({
      status: 404,
    });
    await expect(requests.request(buyer, (await createOrder("DRAFT")).id)).rejects.toMatchObject({
      status: 409,
    });
  });

  it("prefills only earlier submissions and selects bank details for the new invoice currency", async () => {
    async function nextRequest(currency = "EUR") {
      now = new Date(now.getTime() + 1_000);
      const order = await createOrder("APPROVED", currency);
      await requests.request(buyer, order.id);
      await requests.deliver(tenantId, (await eventFor(order.id)).payload, { sendEmail });
      return { order, token: latestToken() };
    }

    const first = await nextRequest();
    const saved = SubmitSupplierInvoiceSchema.parse({
      ...invoice(first.token, "PREFILL-1"),
      bankName: "Example Bank",
      details: {
        legalName: "Updated Supplier Legal Name",
        billingAddress: "42 Example Street",
        billingEmail: "accounts@example.invalid",
        serviceFrom: "2026-11-01",
        serviceTo: "2026-11-30",
        declaredVatCents: 500,
        payment: {
          method: "LOCAL",
          bankCountry: "United States",
          accountHolder: "Example Supplier",
          accountNumber: "00001234",
          routingCode: "LOCAL-TEST",
          reference: "PREFILL-1",
        },
      },
    });
    const priorTime = now;
    now = new Date(now.getTime() + 1_000);
    await submitMultipart(saved).expect(201);
    const next = await nextRequest();
    const review = (token: string) =>
      supertest(app.getHttpServer())
        .post("/public/supplier-invoice-requests/review")
        .send({ token })
        .expect(201);
    expect((await review(next.token)).body).toEqual({
      submitted: false,
      buyerName: "Example Buyer",
      supplierName: "Updated Supplier Legal Name",
      billingPrefilled: true,
      billingAddress: "42 Example Street",
      billingEmail: "accounts@example.invalid",
      orderReference: next.order.poNumber,
      currency: "EUR",
      bankName: "Example Bank",
      payment: {
        method: "LOCAL",
        bankCountry: "United States",
        accountHolder: "Example Supplier",
        accountNumber: "00001234",
        routingCode: "LOCAL-TEST",
      },
      lineItems: [{ description: "Service", quantity: 2, unitCostCents: 2500 }],
    });
    expect(
      await bills.findLatestSupplierInvoiceSubmission({
        ...otherWorkspace,
        supplierPartyId,
        recipient: supplierEmail,
        submittedBefore: now,
      })
    ).toBeNull();

    const olderOpenLink = await nextRequest();
    const otherCurrency = await nextRequest("CHF");
    const crossCurrencyPrefill = (await review(otherCurrency.token)).body;
    expect(crossCurrencyPrefill).toMatchObject({
      billingAddress: "42 Example Street",
      billingPrefilled: true,
    });
    expect(crossCurrencyPrefill).not.toHaveProperty("payment");
    expect(crossCurrencyPrefill).not.toHaveProperty("bankName");

    now = new Date(now.getTime() + 1_000);
    await submitMultipart({
      ...saved,
      token: next.token,
      billNumber: "PREFILL-2",
      bankName: "New EUR Bank",
      details: {
        ...saved.details,
        billingAddress: "43 Example Street",
        payment: {
          method: "LOCAL",
          bankCountry: "United States",
          accountHolder: "Example Supplier",
          accountNumber: "00004321",
        },
      },
    }).expect(201);
    expect((await review(olderOpenLink.token)).body).toMatchObject({
      billingAddress: "42 Example Street",
      bankName: "Example Bank",
      payment: { method: "LOCAL", accountNumber: "00001234" },
    });

    now = new Date(now.getTime() + 1_000);
    await submitMultipart({
      ...saved,
      token: otherCurrency.token,
      billNumber: "PREFILL-CHF",
      bankName: "CHF Bank",
      details: {
        ...saved.details,
        billingAddress: "44 Example Street",
        payment: {
          method: "LOCAL",
          bankCountry: "Switzerland",
          accountHolder: "Example Supplier",
          accountNumber: "00998877",
        },
      },
    }).expect(201);
    const otherCurrencyBill = (await requests.status(buyer, otherCurrency.order.id)).request!;
    await prisma.vendorBill.update({
      where: { id: otherCurrencyBill.vendorBillId! },
      data: { currency: "EUR" },
    });
    const later = await nextRequest();
    expect((await review(later.token)).body).toMatchObject({
      billingAddress: "44 Example Street",
      bankName: "New EUR Bank",
      payment: { method: "LOCAL", accountNumber: "00004321" },
    });

    const contact = { tenantId, partyId: supplierPartyId, type: "EMAIL" as const, isPrimary: true };
    try {
      const newRecipient = "new-recipient@example.invalid";
      await prisma.contactPoint.updateMany({ where: contact, data: { value: newRecipient } });
      const replacement = await nextRequest();
      const oldLinkReview = await review(later.token);
      const replacementReview = await review(replacement.token);
      expect(oldLinkReview.body).not.toHaveProperty("payment");
      expect(replacementReview.body).not.toHaveProperty("payment");
      expect(replacementReview.body).toMatchObject({
        billingEmail: newRecipient,
        billingAddress: "12 Example Street, Building B Floor 2, 10115 Berlin, DE",
      });
    } finally {
      now = priorTime;
      await prisma.contactPoint.updateMany({ where: contact, data: { value: supplierEmail } });
    }
  });

  it("accepts a 10 MiB original and rejects one byte more without consuming the request", async () => {
    const order = await createOrder();
    await requests.request(buyer, order.id);
    await requests.deliver(tenantId, (await eventFor(order.id)).payload, { sendEmail });
    const input = invoice(latestToken(), "ORIGINAL-AT-LIMIT");
    const exactSize = Buffer.alloc(10 * 1024 * 1024, 0x20);
    exactSize.write('<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"/>');

    await submitMultipart(input)
      .attach("file", Buffer.concat([exactSize, Buffer.from(" ")]), "invoice.xml")
      .expect(413);
    expect((await requests.status(buyer, order.id)).request?.vendorBillId).toBeNull();
    await submitMultipart(input)
      .attach("file", exactSize, "invoice.xml")
      .expect(201, { submitted: true });
    expect((await requests.status(buyer, order.id)).request?.state).toBe("SUBMITTED");
  });
});
