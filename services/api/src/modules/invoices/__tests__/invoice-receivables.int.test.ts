import { randomUUID } from "node:crypto";
import {
  PrismaAuditAdapter,
  PrismaDocumentRepoAdapter,
  PrismaFileRepoAdapter,
  PrismaInvoiceEmailDeliveryAdapter,
  PrismaInvoiceReminderStateAdapter,
  PrismaOutboxAdapter,
  PrismaService,
  PrismaUnitOfWork,
} from "@corely/data";
import {
  type EmailSenderPort,
  type ObjectStoragePort,
  type OutboxPort,
  FixedClock,
  INVOICE_DELIVERY_CALLBACK_TAG,
  NoopLogger,
  isErr,
  parseLocalDate,
  unwrap,
} from "@corely/kernel";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { InvoiceEmailRequestedHandler } from "../../background/runtime/modules/invoices/invoice-email-requested.handler";
import { PrismaInvoiceEmailRepository } from "../../background/runtime/modules/invoices/infrastructure/prisma-invoice-email-repository.adapter";
import { CancelInvoiceUseCase } from "../application/use-cases/cancel-invoice/cancel-invoice.usecase";
import { InvoiceAggregate } from "../domain/invoice.aggregate";
import { PrismaInvoiceRepoAdapter } from "../infrastructure/adapters/prisma-invoice-repository.adapter";
import { RecordPaymentUseCase } from "../application/use-cases/record-payment/record-payment.usecase";
import { RecordInvoiceDeliveryCallbackUseCase } from "../application/use-cases/record-invoice-delivery-callback.usecase";
import { SendInvoiceUseCase } from "../application/use-cases/send-invoice/send-invoice.usecase";
import { GetInvoiceByIdUseCase } from "../application/use-cases/get-invoice-by-id/get-invoice-by-id.usecase";

const url = process.env.INVOICE_TEST_DATABASE_URL;
const enabled = Boolean(
  url && /^postgres(?:ql)?:\/\/[^/]+\/corely_invoice_test_[a-z0-9_]+(?:\?.*)?$/.test(url)
);

describe.skipIf(!enabled)("Invoice receivables in PostgreSQL", { timeout: 30_000 }, () => {
  const tenantId = randomUUID();
  const workspaceId = randomUUID();
  const ctx = { tenantId, workspaceId, userId: "fixture-owner" };
  const clock = new FixedClock(new Date("2026-11-20T23:30:00.000Z"));
  const logger = new NoopLogger();
  const to = "synthetic@example.invalid";
  const tenantTimeZone = { getTenantTimeZone: async () => "Europe/Berlin" };
  let prisma: PrismaService;
  let invoices: PrismaInvoiceRepoAdapter;
  let deliveries: PrismaInvoiceEmailDeliveryAdapter;
  let reminderState: PrismaInvoiceReminderStateAdapter;
  let unitOfWork: PrismaUnitOfWork;
  let audit: PrismaAuditAdapter;
  let settle: RecordPaymentUseCase;
  let read: GetInvoiceByIdUseCase;

  beforeAll(async () => {
    vi.stubEnv("DATABASE_URL", url);
    prisma = new PrismaService();
    invoices = new PrismaInvoiceRepoAdapter(prisma);
    deliveries = new PrismaInvoiceEmailDeliveryAdapter(prisma);
    reminderState = new PrismaInvoiceReminderStateAdapter(prisma);
    unitOfWork = new PrismaUnitOfWork(prisma);
    audit = new PrismaAuditAdapter(prisma);
    settle = new RecordPaymentUseCase({
      clock,
      logger,
      audit,
      unitOfWork,
      invoiceRepo: invoices,
      idGenerator: { newId: randomUUID },
    });
    read = new GetInvoiceByIdUseCase({
      clock,
      logger,
      tenantTimeZone,
      deliveries,
      invoiceRepo: invoices,
    });
    await prisma.tenant.create({ data: { id: tenantId, name: "Invoice fixture", slug: tenantId } });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    vi.unstubAllEnvs();
  });

  const issue = async (dueDate = "2026-11-20", sent = true) => {
    const id = randomUUID();
    const now = clock.now();
    const invoice = InvoiceAggregate.createDraft({
      id,
      tenantId: workspaceId,
      customerPartyId: randomUUID(),
      currency: "EUR",
      lineItems: [
        { id: randomUUID(), description: "Synthetic service", qty: 1, unitPriceCents: 10_000 },
      ],
      createdAt: now,
    });
    invoice.dueDate = parseLocalDate(dueDate);
    await invoices.create(workspaceId, invoice);
    invoice.finalize(id, now, now, { name: "Fixture customer", email: to });
    if (sent) {
      invoice.markSent(now, now);
    }
    await invoices.save(workspaceId, invoice, { expectedRevision: invoice.revision });
    return id;
  };

  const enqueueWith = (outbox: OutboxPort) =>
    new SendInvoiceUseCase({
      clock,
      logger,
      audit,
      unitOfWork,
      outbox,
      deliveryRepo: deliveries,
      invoiceRepo: invoices,
      idGenerator: { newId: randomUUID },
      reminderState,
      tenantTimeZone,
      reminderSettings: {
        getPolicy: async () => ({
          startAfterDays: 7,
          maxReminders: 0,
          sendOnlyOnWeekdays: true,
        }),
      },
    });

  async function eventFor(deliveryId: string) {
    const event = await prisma.outboxEvent.findFirstOrThrow({
      where: {
        tenantId: workspaceId,
        eventType: "invoice.email.requested",
        payloadJson: { contains: deliveryId },
      },
    });
    return {
      id: event.id,
      tenantId: workspaceId,
      eventType: event.eventType,
      payload: JSON.parse(event.payloadJson) as unknown,
    };
  }

  function worker(sendEmail: EmailSenderPort["sendEmail"]) {
    const storage: ObjectStoragePort = {
      createSignedUploadUrl: vi.fn(),
      createSignedDownloadUrl: vi.fn(),
      headObject: vi.fn(),
      putObject: vi.fn(),
      getObject: vi.fn(),
      provider: () => "s3",
      bucket: () => "fixture",
    };
    return new InvoiceEmailRequestedHandler(
      { sendEmail },
      new PrismaInvoiceEmailRepository(prisma),
      deliveries,
      new PrismaDocumentRepoAdapter(prisma),
      new PrismaFileRepoAdapter(prisma),
      { forFile: () => storage },
      { getByEngagement: vi.fn().mockResolvedValue(null) },
      {}
    );
  }

  it("replays authorized receipts and reconciles credit evidence without adding cash", async () => {
    const invoiceId = await issue();
    const payment = { invoiceId, amountCents: 2_000, idempotencyKey: randomUUID() };
    const recorded = await Promise.all([
      settle.execute(payment, ctx),
      settle.execute(payment, ctx),
    ]);
    expect(recorded.map((result) => unwrap(result).invoice.totals.dueCents)).toEqual([
      8_000, 8_000,
    ]);
    const credit = { invoiceId, amountCents: 5_000, creditReference: "CREDIT-355" };
    const result = unwrap(await settle.execute(credit, ctx)).invoice;
    expect(result.totals).toMatchObject({
      paidCents: 2_000,
      creditedCents: 5_000,
      dueCents: 3_000,
    });
    expect(result.credits).toEqual([
      expect.objectContaining({ reference: "CREDIT-355", amountCents: 5_000 }),
    ]);
    expect(unwrap(await settle.execute(credit, ctx)).invoice.credits).toHaveLength(1);

    const crossWorkspace = await settle.execute(
      { ...credit, creditReference: "OTHER" },
      { ...ctx, workspaceId: randomUUID() }
    );
    expect(isErr(crossWorkspace)).toBe(true);
    const reusedInWorkspace = await settle.execute({ ...credit, invoiceId: await issue() }, ctx);
    expect(isErr(reusedInWorkspace)).toBe(true);
    expect(
      isErr(await settle.execute({ ...credit, creditReference: "OVER", amountCents: 3_001 }, ctx))
    ).toBe(true);
    expect(isErr(await settle.execute({ invoiceId, amountCents: 3_001 }, ctx))).toBe(true);

    const final = unwrap(
      await settle.execute({ ...credit, amountCents: 3_000, creditReference: "FINAL" }, ctx)
    ).invoice;
    expect(final).toMatchObject({
      status: "SENT",
      totals: { paidCents: 2_000, creditedCents: 8_000, dueCents: 0 },
    });
    expect(isErr(await settle.execute({ invoiceId, amountCents: 1 }, ctx))).toBe(true);
    expect(
      unwrap(await read.execute({ invoiceId }, ctx)).capabilities?.badges.map(({ key }) => key)
    ).not.toContain("PARTIALLY_PAID");
    expect(await prisma.invoicePayment.count({ where: { invoiceId } })).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: { tenantId, entityId: invoiceId, action: "invoice.credit.applied" },
      })
    ).toBe(2);
  });

  it("keeps Resend available for a paid invoice without changing its payment status", async () => {
    const invoiceId = await issue();
    expect(
      unwrap(await settle.execute({ invoiceId, amountCents: 10_000 }, ctx)).invoice.status
    ).toBe("PAID");
    expect(unwrap(await read.execute({ invoiceId }, ctx)).capabilities?.actions).toContainEqual(
      expect.objectContaining({ key: "resend", placement: "overflow", enabled: true })
    );
    const send = enqueueWith(new PrismaOutboxAdapter(prisma));
    const delivery = unwrap(await send.execute({ invoiceId, to, attachPdf: false }, ctx));
    const sendEmail = vi
      .fn<EmailSenderPort["sendEmail"]>()
      .mockResolvedValue({ provider: "resend" });
    await worker(sendEmail).handle(await eventFor(delivery.deliveryId));
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(unwrap(await read.execute({ invoiceId }, ctx)).invoice.status).toBe("PAID");
  });

  it("rolls back a failed enqueue and safely retries a real delivery record", async () => {
    const invoiceId = await issue("2026-11-20", false);
    const input = { invoiceId, to, attachPdf: false, idempotencyKey: randomUUID() };
    const standardOutbox = new PrismaOutboxAdapter(prisma);
    const brokenOutbox: OutboxPort = {
      async enqueue(event, tx) {
        await standardOutbox.enqueue(event, tx);
        throw new Error("Simulated transaction failure");
      },
    };
    await expect(enqueueWith(brokenOutbox).execute(input, ctx)).rejects.toThrow(
      "Simulated transaction failure"
    );
    expect(await deliveries.findByIdempotencyKey(workspaceId, input.idempotencyKey)).toBeNull();
    expect(
      await prisma.outboxEvent.count({
        where: { tenantId: workspaceId, payloadJson: { contains: invoiceId } },
      })
    ).toBe(0);

    const send = enqueueWith(standardOutbox);
    const queued = await Promise.all([send.execute(input, ctx), send.execute(input, ctx)]);
    const first = unwrap(queued[0]);
    expect(unwrap(queued[1])).toEqual(first);
    expect(first.status).toBe("QUEUED");
    expect(
      unwrap(await read.execute({ invoiceId }, ctx)).invoice.emailDeliveries?.[0]?.status
    ).toBe("QUEUED");

    const providerId = randomUUID();
    const tags = { [INVOICE_DELIVERY_CALLBACK_TAG]: first.deliveryId };
    const callback = new RecordInvoiceDeliveryCallbackUseCase(deliveries);
    const delivered = { type: "email.delivered", data: { email_id: providerId, to: [to], tags } };
    const sendEmail = vi
      .fn<EmailSenderPort["sendEmail"]>()
      .mockRejectedValueOnce(new Error("provider temporarily unavailable"))
      .mockImplementationOnce(async () => {
        expect(await callback.execute(delivered)).toBe("retry");
        return { provider: "resend", providerMessageId: providerId };
      });
    const handler = worker(sendEmail);
    const event = await eventFor(first.deliveryId);
    await expect(handler.handle(event)).rejects.toThrow("provider temporarily unavailable");
    expect((await deliveries.findById(workspaceId, first.deliveryId))?.status).toBe("FAILED");
    await handler.handle(event);
    const sent = await deliveries.findById(workspaceId, first.deliveryId);
    expect(sent?.status).toBe("SENT");
    expect(sendEmail.mock.calls[0][0].idempotencyKey).toEqual(
      sendEmail.mock.calls[1][0].idempotencyKey
    );
    for (const [message] of sendEmail.mock.calls) {
      expect(message.tags).toEqual([
        { name: INVOICE_DELIVERY_CALLBACK_TAG, value: first.deliveryId },
      ]);
    }

    await deliveries.updateStatusByProviderMessageId(providerId, "DELIVERED", {
      to: "copy@example.invalid",
    });
    expect((await deliveries.findById(workspaceId, first.deliveryId))?.status).toBe("SENT");
    expect(await callback.execute(delivered)).toBe("received");
    await deliveries.updateStatusByProviderMessageId(providerId, "DELAYED", { to });
    await handler.handle(event);
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(
      unwrap(await read.execute({ invoiceId }, ctx)).invoice.emailDeliveries?.[0]?.status
    ).toBe("DELIVERED");
  });

  it("keeps an accepted reminder linked when a stale worker later stops delivery", async () => {
    const invoiceId = await issue();
    const send = enqueueWith(new PrismaOutboxAdapter(prisma));
    const { deliveryId } = unwrap(
      await send.execute(
        {
          invoiceId,
          to,
          attachPdf: false,
          reminderDueCents: 10_000,
          subject: "Reviewed reminder",
          message: "Reviewed message",
          idempotencyKey: randomUUID(),
        },
        ctx
      )
    );
    const providerMessageId = randomUUID();
    const sendEmail = vi
      .fn<EmailSenderPort["sendEmail"]>()
      .mockResolvedValue({ provider: "resend", providerMessageId });
    const handler = worker(sendEmail);
    const event = await eventFor(deliveryId);
    const save = vi
      .spyOn(deliveries, "recordAcceptedSend")
      .mockRejectedValueOnce(new Error("Delivery status write failed"));
    const checkStarted = Promise.withResolvers<void>();
    const staleReminderCheck = Promise.withResolvers<boolean>();
    const canSend = vi
      .spyOn(PrismaInvoiceEmailRepository.prototype, "canSendReminder")
      .mockImplementationOnce(() => {
        checkStarted.resolve();
        return staleReminderCheck.promise;
      });
    const staleWorker = handler.handle(event);
    try {
      await checkStarted.promise;
      await expect(handler.handle(event)).rejects.toThrow("Delivery status write failed");
      expect(await deliveries.findById(workspaceId, deliveryId)).toMatchObject({
        status: "SENT",
        providerMessageId,
      });

      unwrap(await settle.execute({ invoiceId, amountCents: 10_000 }, ctx));
      staleReminderCheck.resolve(false);
      await staleWorker;
      expect(await deliveries.findById(workspaceId, deliveryId)).toMatchObject({
        status: "SENT",
        providerMessageId,
      });
      await handler.handle(event);
      expect(sendEmail).toHaveBeenCalledTimes(1);

      const callback = new RecordInvoiceDeliveryCallbackUseCase(deliveries);
      await expect(
        callback.execute({
          type: "email.delivered",
          data: {
            email_id: providerMessageId,
            to: [to],
            tags: { [INVOICE_DELIVERY_CALLBACK_TAG]: deliveryId },
          },
        })
      ).resolves.toBe("received");
      expect(await deliveries.findById(workspaceId, deliveryId)).toMatchObject({
        status: "DELIVERED",
        providerMessageId,
      });
    } finally {
      staleReminderCheck.resolve(false);
      await Promise.allSettled([staleWorker]);
      canSend.mockRestore();
      save.mockRestore();
    }
  });

  it("deduplicates reviewed and scheduled reminders and suppresses queued reminders after settlement", async () => {
    const invoiceId = await issue();
    const send = enqueueWith(new PrismaOutboxAdapter(prisma));
    const input = {
      invoiceId,
      to,
      attachPdf: false,
      reminderDueCents: 10_000,
      subject: "Reviewed reminder",
      message: "Reviewed message",
    };
    const first = unwrap(await send.execute({ ...input, idempotencyKey: randomUUID() }, ctx));
    const scheduled = unwrap(
      await send.execute(
        { ...input, idempotencyKey: randomUUID() },
        {
          ...ctx,
          userId: "system",
          metadata: { scheduledInvoiceReminder: true },
        }
      )
    );
    expect(scheduled).toEqual(first);
    expect((await deliveries.findById(workspaceId, first.deliveryId))?.reminderDate).toBe(
      "2026-11-21"
    );
    const readResult = unwrap(await read.execute({ invoiceId }, ctx));
    expect(readResult.capabilities?.badges.some(({ key }) => key === "OVERDUE")).toBe(true);

    unwrap(
      await settle.execute({ invoiceId, creditReference: "CREDIT-ALL", amountCents: 10_000 }, ctx)
    );
    const sendEmail = vi.fn<EmailSenderPort["sendEmail"]>();
    await worker(sendEmail).handle(await eventFor(first.deliveryId));
    expect(sendEmail).not.toHaveBeenCalled();
    expect((await deliveries.findById(workspaceId, first.deliveryId))?.status).toBe("FAILED");

    const notOverdueId = await issue("2026-11-21");
    expect(isErr(await send.execute({ ...input, invoiceId: notOverdueId }, ctx))).toBe(true);
    const staleId = await issue();
    unwrap(await settle.execute({ invoiceId: staleId, amountCents: 1_000 }, ctx));
    expect(isErr(await send.execute({ ...input, invoiceId: staleId }, ctx))).toBe(true);
  });

  it("stops a reviewed reminder when the invoice is canceled before delivery", async () => {
    const invoiceId = await issue();
    const send = enqueueWith(new PrismaOutboxAdapter(prisma));
    const output = unwrap(
      await send.execute(
        {
          invoiceId,
          to,
          attachPdf: false,
          reminderDueCents: 10_000,
          message: "Reviewed reminder before cancellation",
        },
        ctx
      )
    );
    const cancel = new CancelInvoiceUseCase({
      clock,
      logger,
      audit,
      unitOfWork,
      invoiceRepo: invoices,
    });
    unwrap(await cancel.execute({ invoiceId, reason: "Canceled before handoff" }, ctx));

    const sendEmail = vi.fn<EmailSenderPort["sendEmail"]>();
    await worker(sendEmail).handle(await eventFor(output.deliveryId));
    expect(sendEmail).not.toHaveBeenCalled();
    expect((await deliveries.findById(workspaceId, output.deliveryId))?.status).toBe("FAILED");
  });

  it("claims an eligible configured reminder by trusted tenant and invoice workspace", async () => {
    const invoiceId = await issue("2026-11-18");
    const state = await reminderState.upsertInitialState({
      id: randomUUID(),
      tenantId,
      workspaceId,
      invoiceId,
      nextReminderAt: clock.now(),
    });
    const options = {
      limit: 10,
      lockId: randomUUID(),
      lockTtlMs: 300_000,
      todayLocalDate: "2026-11-21",
    };
    expect(
      await reminderState.claimDueReminders(tenantId, workspaceId, clock.now(), {
        ...options,
        graceDays: 4,
      })
    ).toHaveLength(0);
    expect(
      await reminderState.claimDueReminders(tenantId, randomUUID(), clock.now(), {
        ...options,
        graceDays: 3,
      })
    ).toHaveLength(0);
    const claimed = await reminderState.claimDueReminders(tenantId, workspaceId, clock.now(), {
      ...options,
      graceDays: 3,
    });
    expect(claimed.map(({ id }) => id)).toContain(state.id);
  });
});
