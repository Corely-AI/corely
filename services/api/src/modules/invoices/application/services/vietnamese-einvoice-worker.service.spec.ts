import { beforeEach, describe, expect, it, vi } from "vitest";
import { NoopLogger, unwrap, type TransactionContext, type UnitOfWorkPort } from "@corely/kernel";
import { InvoiceAggregate } from "../../domain/invoice.aggregate";
import { FakeInvoiceRepository } from "../../testkit/fakes/fake-invoice-repo";
import {
  VietnameseEInvoiceProviderUncertain,
  type VietnameseEInvoiceProviderInput,
  type VietnameseEInvoiceProviderResult,
} from "../ports/vietnamese-einvoice-provider.port";
import type {
  VietnameseEInvoiceOwner,
  VietnameseEInvoiceRecord,
  VietnameseEInvoiceRecordsPort,
} from "../ports/vietnamese-einvoice-records.port";
import { CancelInvoiceUseCase } from "../use-cases/cancel-invoice/cancel-invoice.usecase";
import { VietnameseEInvoiceWorkerService } from "./vietnamese-einvoice-worker.service";
import { sha256 } from "./vietnamese-einvoice-payload";

const initialDate = new Date("2026-11-28T07:00:00Z");
const owner: VietnameseEInvoiceOwner = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  invoiceId: "00000000-0000-4000-8000-000000000001",
};
const replacementOwner = { ...owner, invoiceId: "00000000-0000-4000-8000-000000000002" };
const legalEntityId = "synthetic-company";
const body: VietnameseEInvoiceProviderInput = {
  issueDate: "2026-11-28",
  refId: owner.invoiceId,
  series: "1C26TXX",
  seller: { name: "Synthetic seller", taxCode: "0000000000", address: "Hanoi fixture" },
  buyer: { name: "Synthetic buyer", taxCode: "0000000001", address: "Buyer fixture" },
  subtotal: 5_000_001,
  tax: 400_000,
  total: 5_400_001,
  paymentMethod: "BANK_TRANSFER",
  totalAmountInWords: "Fixture",
  lines: [
    {
      description: "Service",
      kind: "REDUCED",
      rateBps: 800,
      quantity: 1,
      unitPrice: 5_000_001,
      net: 5_000_001,
      tax: 400_000,
    },
  ],
};
const makeXml = (number: string) =>
  Buffer.from(
    `<HDon><TTChung><SHDon>${number}</SHDon></TTChung><Signature>Mẫu</Signature></HDon>`,
    "utf8"
  );

function submitted(target = owner): VietnameseEInvoiceRecord {
  return {
    status: {
      invoiceId: target.invoiceId,
      refId: target.invoiceId,
      provider: "MISA_MEINVOICE",
      status: "SUBMITTED",
      reviewedAt: initialDate.toISOString(),
      submittedAt: initialDate.toISOString(),
    },
    fingerprint: "synthetic",
    legalEntityId,
    reviewedBy: "synthetic-accountant",
    payload: { ...body, refId: target.invoiceId },
    attemptCount: 0,
  };
}

function fakeRuntime() {
  const config = { enabled: true, legalEntityId, series: body.series };
  const stored = new Map<string, VietnameseEInvoiceRecord>([[owner.invoiceId, submitted()]]);
  const bytes = new Map<string, Buffer>();
  const archived = new Map<string, Buffer>();
  let time = initialDate.getTime();
  const clock = {
    now: () => new Date(time),
    advanceMs: (milliseconds: number) => {
      time += milliseconds;
    },
  };
  const provider = {
    available: true,
    submit: vi.fn<VietnameseEInvoiceWorkerServiceProvider["submit"]>(),
    lookup: vi.fn<VietnameseEInvoiceWorkerServiceProvider["lookup"]>(),
    downloadXml: vi.fn<VietnameseEInvoiceWorkerServiceProvider["downloadXml"]>(),
  };
  const access = { available: true };
  const audit = { log: vi.fn(async () => {}) };
  let serial: Promise<unknown> = Promise.resolve();
  const uow: UnitOfWorkPort = {
    withinTransaction: (run) => {
      const step = serial.then(() => run({} as TransactionContext));
      serial = step.catch(() => undefined);
      return step;
    },
  };
  const invoices = new FakeInvoiceRepository();
  invoices.invoices = [owner, replacementOwner].map(
    ({ invoiceId }, index) =>
      new InvoiceAggregate({
        id: invoiceId,
        tenantId: owner.workspaceId,
        number: `SYNTHETIC-${index + 1}`,
        status: "ISSUED",
        currency: "VND",
        createdAt: initialDate,
        updatedAt: initialDate,
        customerPartyId: "synthetic-buyer",
        legalEntityId,
        lineItems: [],
        payments: [],
      })
  );
  const findInvoice = invoices.findById.bind(invoices);
  vi.spyOn(invoices, "findById").mockImplementation(async (workspaceId, invoiceId) => {
    const storedInvoice = await findInvoice(workspaceId, invoiceId);
    return storedInvoice ? new InvoiceAggregate(storedInvoice) : null;
  });
  const records: VietnameseEInvoiceRecordsPort = {
    lock: vi.fn(async () => {}),
    getSettings: async () => config,
    saveSettings: async () => {},
    get: async (target) => stored.get(target.invoiceId) ?? null,
    save: async (target, value) => {
      stored.set(target.invoiceId, value);
    },
  };
  const worker = new VietnameseEInvoiceWorkerService(
    invoices,
    records,
    provider,
    { available: () => access.available },
    {
      stage: async (target, content) => {
        bytes.set(target.invoiceId, content);
        return {
          filename: "fixture.xml",
          contentType: "application/xml",
          sizeBytes: content.length,
          objectKey: target.invoiceId,
        };
      },
      register: async (target, staged) => {
        archived.set(target.invoiceId, bytes.get(staged.objectKey)!);
      },
      read: async (target) => archived.get(target.invoiceId) ?? null,
    },
    uow,
    audit,
    clock
  );
  const cancel = new CancelInvoiceUseCase({
    logger: new NoopLogger(),
    invoiceRepo: invoices,
    eInvoices: records,
    unitOfWork: uow,
    clock,
    audit,
  });
  return {
    config,
    stored,
    archived,
    clock,
    provider,
    audit,
    worker,
    access,
    invoices,
    records,
    cancel,
  };
}

type VietnameseEInvoiceWorkerServiceProvider = ConstructorParameters<
  typeof VietnameseEInvoiceWorkerService
>[2];

describe("Vietnamese electronic invoice worker", () => {
  let runtime: ReturnType<typeof fakeRuntime>;
  beforeEach(() => {
    runtime = fakeRuntime();
  });

  it("reconciles delayed acceptance after timeout and duplicate notifications without resubmitting", async () => {
    const { provider, stored, worker, archived } = runtime;
    provider.submit.mockRejectedValueOnce(new VietnameseEInvoiceProviderUncertain());
    await expect(worker.process(owner, "submit")).rejects.toThrow(
      "Reconcile with the original reference"
    );
    expect(stored.get(owner.invoiceId)).toMatchObject({
      attemptCount: 1,
      status: { status: "SUBMITTED" },
    });
    provider.lookup.mockResolvedValueOnce({ status: "NOT_VISIBLE" });
    await worker.process(owner, "submit");
    expect(stored.get(owner.invoiceId)?.status.lastProviderCode).toBe("AWAITING_PROVIDER");
    const originalXml = makeXml("00000217");
    provider.lookup.mockResolvedValue({
      status: "ACCEPTED",
      transactionId: "ORIGINAL_TX",
      authorityCode: "ORIGINAL_CODE",
    });
    provider.downloadXml.mockResolvedValue(originalXml);
    await Promise.all([worker.process(owner, "reconcile"), worker.process(owner, "reconcile")]);
    expect(provider.submit).toHaveBeenCalledTimes(1);
    expect(archived.get(owner.invoiceId)).toEqual(originalXml);
    expect(stored.get(owner.invoiceId)?.status).toMatchObject({
      status: "ACCEPTED",
      authority: { authorityCode: "ORIGINAL_CODE", number: "00000217" },
      xml: { sha256: sha256(originalXml) },
    });
  });

  it("retries at most once after checking an invisible provider record with the same RefID and preserves rejection", async () => {
    const { provider, stored, clock, worker } = runtime;
    provider.submit.mockRejectedValueOnce(new VietnameseEInvoiceProviderUncertain());
    await expect(worker.process(owner, "submit")).rejects.toThrow("MISA has not confirmed");
    provider.lookup.mockResolvedValue({ status: "NOT_VISIBLE" });
    await worker.process(owner, "retry");
    expect(provider.submit).toHaveBeenCalledTimes(1);
    clock.advanceMs(61_000);
    provider.submit.mockResolvedValueOnce({ status: "REJECTED", code: "InvalidTaxCode" });
    await Promise.all([worker.process(owner, "retry"), worker.process(owner, "retry")]);
    expect(provider.submit.mock.calls.map(([payload]) => payload.refId)).toEqual([
      owner.invoiceId,
      owner.invoiceId,
    ]);
    expect(stored.get(owner.invoiceId)?.status).toMatchObject({
      status: "REJECTED",
      lastProviderCode: "InvalidTaxCode",
    });
  });

  it("keeps a paused first submission untouched and resumes it without looking up an unsent reference", async () => {
    const { provider, stored, worker, config } = runtime;
    config.enabled = false;
    await worker.process(owner, "submit");
    await worker.process(owner, "reconcile");
    await worker.process(owner, "retry");
    expect(provider.lookup).not.toHaveBeenCalled();
    expect(provider.submit).not.toHaveBeenCalled();
    expect(stored.get(owner.invoiceId)?.attemptCount).toBe(0);

    config.enabled = true;
    provider.submit.mockResolvedValueOnce({ status: "REJECTED", code: "Synthetic rejection" });
    await worker.process(owner, "submit");
    expect(provider.submit).toHaveBeenCalledWith(body);
  });

  it("does not use a lookup started before the retry interval elapsed", async () => {
    const { provider, stored, clock, worker } = runtime;
    provider.submit.mockRejectedValueOnce(new VietnameseEInvoiceProviderUncertain());
    await expect(worker.process(owner, "submit")).rejects.toThrow("Reconcile");
    clock.advanceMs(59_000);
    provider.lookup.mockImplementationOnce(async () => {
      clock.advanceMs(2_000);
      return { status: "NOT_VISIBLE" };
    });
    await worker.process(owner, "retry");
    expect(provider.submit).toHaveBeenCalledTimes(1);
    expect(stored.get(owner.invoiceId)?.attemptCount).toBe(1);

    provider.lookup.mockResolvedValueOnce({ status: "NOT_VISIBLE" });
    provider.submit.mockResolvedValueOnce({ status: "REJECTED" });
    await worker.process(owner, "retry");
    expect(provider.submit).toHaveBeenCalledTimes(2);
    expect(stored.get(owner.invoiceId)?.attemptCount).toBe(2);
  });

  it("records a skipped claim at Vietnam midnight without attempting the provider request", async () => {
    const { provider, stored, worker, clock, audit, cancel } = runtime;
    clock.advanceMs(Date.parse("2026-11-28T16:59:59Z") - initialDate.getTime());
    audit.log.mockImplementationOnce(async () => {
      clock.advanceMs(2_000);
    });
    await worker.process(owner, "submit");
    expect(provider.submit).not.toHaveBeenCalled();
    expect(provider.lookup).not.toHaveBeenCalled();
    expect(stored.get(owner.invoiceId)).toMatchObject({ attemptCount: 0 });
    expect(stored.get(owner.invoiceId)?.lastAttemptAt).toBeUndefined();
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "invoice.vn-einvoice.provider-request-skipped",
        metadata: expect.objectContaining({ reason: "ISSUE_DATE_PASSED" }),
      }),
      expect.anything()
    );
    expect(unwrap(await cancel.execute({ invoiceId: owner.invoiceId }, owner)).invoice.status).toBe(
      "CANCELED"
    );
  });

  it("blocks the provider send when cancellation commits first", async () => {
    const { provider, worker, cancel, records } = runtime;
    const canceled = unwrap(await cancel.execute({ invoiceId: owner.invoiceId }, owner));
    expect(canceled.invoice.status).toBe("CANCELED");
    await worker.process(owner, "submit");
    expect(provider.submit).not.toHaveBeenCalled();
    expect(records.lock).toHaveBeenCalledTimes(2);
  });

  it("blocks cancellation while a claimed provider request is in flight and after acceptance", async () => {
    const { provider, worker, cancel, invoices, records } = runtime;
    let startRequest!: () => void;
    let finishRequest!: (result: VietnameseEInvoiceProviderResult) => void;
    const requestStarted = new Promise<void>((resolve) => (startRequest = resolve));
    const result = new Promise<VietnameseEInvoiceProviderResult>(
      (resolve) => (finishRequest = resolve)
    );
    provider.submit.mockImplementationOnce(() => {
      startRequest();
      return result;
    });
    provider.downloadXml.mockResolvedValueOnce(makeXml("00000217"));
    const processing = worker.process(owner, "submit");
    await requestStarted;
    try {
      expect(await cancel.execute({ invoiceId: owner.invoiceId }, owner)).toMatchObject({
        ok: false,
        error: { message: expect.stringContaining("Reconcile") },
      });
      expect(await invoices.findById(owner.workspaceId, owner.invoiceId)).toMatchObject({
        status: "ISSUED",
      });
    } finally {
      finishRequest({ status: "ACCEPTED", transactionId: "ACCEPTED_TX", authorityCode: "CODE" });
    }
    await processing;
    expect(await cancel.execute({ invoiceId: owner.invoiceId }, owner)).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("electronic correction workflow") },
    });
    expect(records.lock).toHaveBeenCalled();
  });

  it("fails active drain work when sandbox access is unavailable and archives after access returns", async () => {
    const { provider, worker, access, archived, stored } = runtime;
    provider.submit.mockRejectedValueOnce(new VietnameseEInvoiceProviderUncertain());
    await expect(worker.process(owner, "submit")).rejects.toThrow("Reconcile");
    access.available = false;
    await expect(worker.process(owner, "reconcile")).rejects.toThrow("Reconcile");
    expect(provider.lookup).not.toHaveBeenCalled();

    access.available = true;
    provider.lookup.mockImplementationOnce(async () => {
      access.available = false;
      return { status: "ACCEPTED", transactionId: "ACCEPTED_TX", authorityCode: "CODE" };
    });
    await expect(worker.process(owner, "reconcile")).rejects.toThrow("Reconcile");
    expect(stored.get(owner.invoiceId)?.status).toMatchObject({ status: "ACCEPTED" });
    expect(provider.downloadXml).not.toHaveBeenCalled();

    access.available = true;
    const xml = makeXml("00000217");
    provider.downloadXml.mockResolvedValueOnce(xml);
    await worker.process(owner, "reconcile");
    expect(archived.get(owner.invoiceId)).toEqual(xml);
    expect(provider.submit).toHaveBeenCalledTimes(1);
  });

  it("pauses sending while allowing original capture and a linked replacement to retain the original XML", async () => {
    const { provider, stored, worker, config, archived } = runtime;
    config.series = "1C26TYY";
    await worker.process(owner, "submit");
    expect(provider.submit).not.toHaveBeenCalled();
    config.series = body.series;
    config.enabled = false;
    provider.lookup.mockResolvedValue({ status: "SUBMITTED" });
    await worker.process(owner, "submit");
    expect(provider.submit).not.toHaveBeenCalled();
    stored.set(owner.invoiceId, { ...submitted(), attemptCount: 1 });
    const originalXml = makeXml("00000217");
    provider.lookup.mockResolvedValueOnce({
      status: "ACCEPTED",
      transactionId: "ORIGINAL_TX",
      authorityCode: "ORIGINAL_CODE",
    });
    provider.downloadXml.mockResolvedValueOnce(originalXml);
    await worker.process(owner, "reconcile");
    expect(archived.get(owner.invoiceId)).toEqual(originalXml);
    config.enabled = true;
    const replacement = submitted(replacementOwner);
    replacement.status.originalInvoiceId = owner.invoiceId;
    replacement.payload.replaces = {
      issueDate: body.issueDate,
      number: "00000217",
      reason: "Synthetic correction",
      series: body.series,
    };
    stored.set(replacementOwner.invoiceId, replacement);
    const replacementXml = makeXml("00000218");
    provider.submit.mockResolvedValueOnce({ status: "SUBMITTED", transactionId: "REPLACEMENT_TX" });
    provider.lookup
      .mockResolvedValueOnce({
        status: "ACCEPTED",
        transactionId: "REPLACEMENT_TX",
        authorityCode: "REPLACEMENT_CODE",
        referenceType: 0,
      })
      .mockResolvedValueOnce({
        status: "ACCEPTED",
        transactionId: "REPLACEMENT_TX",
        authorityCode: "REPLACEMENT_CODE",
        referenceType: 1,
      });
    provider.downloadXml.mockResolvedValueOnce(replacementXml);
    await expect(worker.process(replacementOwner, "submit")).rejects.toThrow("Reconcile");
    expect(stored.get(owner.invoiceId)?.status.replacedByInvoiceId).toBeUndefined();
    await worker.process(replacementOwner, "reconcile");
    expect(stored.get(owner.invoiceId)?.status.replacedByInvoiceId).toBe(
      replacementOwner.invoiceId
    );
    expect(stored.get(replacementOwner.invoiceId)?.status).toMatchObject({
      status: "ACCEPTED",
      originalInvoiceId: owner.invoiceId,
    });
    expect(archived.get(owner.invoiceId)).toEqual(originalXml);
    expect(archived.get(replacementOwner.invoiceId)).toEqual(replacementXml);
  });
});
