import { vi } from "vitest";
import {
  NoopLogger,
  parseLocalDate,
  type TransactionContext,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { InvoiceAggregate } from "../../domain/invoice.aggregate";
import { FakeInvoiceRepository } from "../../testkit/fakes/fake-invoice-repo";
import type { VietnameseEInvoiceProviderInput } from "../ports/vietnamese-einvoice-provider.port";
import type {
  VietnameseEInvoiceOwner,
  VietnameseEInvoiceRecord,
  VietnameseEInvoiceRecordsPort,
} from "../ports/vietnamese-einvoice-records.port";
import { CancelInvoiceUseCase } from "../use-cases/cancel-invoice/cancel-invoice.usecase";
import { VietnameseEInvoiceWorkerService } from "./vietnamese-einvoice-worker.service";

export const initialDate = new Date("2026-11-28T07:00:00Z");
export const owner: VietnameseEInvoiceOwner = {
  tenantId: "tenant-a",
  workspaceId: "workspace-a",
  invoiceId: "00000000-0000-4000-8000-000000000001",
};
export const replacementOwner = { ...owner, invoiceId: "00000000-0000-4000-8000-000000000002" };
const legalEntityId = "synthetic-company";
export const body: VietnameseEInvoiceProviderInput = {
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
export const makeXml = (number: string) =>
  Buffer.from(
    `<HDon><TTChung><SHDon>${number}</SHDon></TTChung><Signature>Mẫu</Signature></HDon>`,
    "utf8"
  );

export function submitted(target = owner): VietnameseEInvoiceRecord {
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

export function fakeRuntime() {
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
        invoiceDate: parseLocalDate(body.issueDate),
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
    uow,
  };
}

type VietnameseEInvoiceWorkerServiceProvider = ConstructorParameters<
  typeof VietnameseEInvoiceWorkerService
>[2];
