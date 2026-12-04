import { beforeEach, describe, expect, it, vi } from "vitest";
import { type TransactionContext, type UnitOfWorkPort } from "@corely/kernel";
import { InvoiceAggregate } from "../../domain/invoice.aggregate";
import {
  VietnameseEInvoiceProviderUncertain,
  type VietnameseEInvoiceProviderInput,
} from "../ports/vietnamese-einvoice-provider.port";
import type {
  VietnameseEInvoiceOwner,
  VietnameseEInvoiceRecord,
} from "../ports/vietnamese-einvoice-records.port";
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
  const audit = { log: vi.fn(async () => {}) };
  let serial: Promise<unknown> = Promise.resolve();
  const uow: UnitOfWorkPort = {
    withinTransaction: (run) => {
      const step = serial.then(() => run({} as TransactionContext));
      serial = step.catch(() => undefined);
      return step;
    },
  };
  const worker = new VietnameseEInvoiceWorkerService(
    {
      findById: async (_workspaceId, id) =>
        new InvoiceAggregate({
          id,
          tenantId: owner.workspaceId,
          status: "ISSUED",
          currency: "VND",
          createdAt: initialDate,
          updatedAt: initialDate,
          customerPartyId: "synthetic-buyer",
          legalEntityId,
          lineItems: [],
          payments: [],
        }),
    },
    {
      lock: async () => {},
      getSettings: async () => config,
      saveSettings: async () => {},
      get: async (target) => stored.get(target.invoiceId) ?? null,
      save: async (target, value) => {
        stored.set(target.invoiceId, value);
      },
    },
    provider,
    { available: () => true },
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
  return { config, stored, archived, clock, provider, audit, worker };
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
