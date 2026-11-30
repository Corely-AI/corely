import { beforeEach, describe, expect, it } from "vitest";
import { CreateInvoiceUseCase } from "./create-invoice.usecase";
import { FakeInvoiceRepository } from "../../../testkit/fakes/fake-invoice-repo";
import {
  FakeIdGenerator,
  FixedClock,
  NoopLogger,
  unwrap,
  isErr,
  NotFoundError,
  parseLocalDate,
} from "@corely/kernel";
import { TimeService } from "@corely/kernel";
import { FakeCustomerQueryPort } from "../../../testkit/fakes/fake-customer-query";
import { InvoiceAggregate } from "../../../domain/invoice.aggregate";

const originalPeriod = { startDate: "2024-12-01", endDate: "2024-12-15" };
const revisedPeriod = { startDate: "2024-12-02", endDate: "2024-12-16" };

describe("CreateInvoiceUseCase", () => {
  let useCase: CreateInvoiceUseCase;
  let repo: FakeInvoiceRepository;
  let customers: FakeCustomerQueryPort;

  beforeEach(() => {
    repo = new FakeInvoiceRepository();
    customers = new FakeCustomerQueryPort();
    customers.setSnapshot("tenant-1", {
      partyId: "cust-1",
      displayName: "Acme",
      email: "billing@acme.com",
      vatId: "VAT123",
      billingAddress: { line1: "123 Main St", city: "NYC", country: "US" },
    });
    const clock = new FixedClock(new Date("2025-01-01T00:00:00.000Z"));
    const timeService = new TimeService(clock, {
      async getTenantTimeZone() {
        return "UTC";
      },
    });
    useCase = new CreateInvoiceUseCase({
      logger: new NoopLogger(),
      invoiceRepo: repo,
      idGenerator: new FakeIdGenerator(["inv-1", "line-1"]),
      clock,
      timeService,
      customerQuery: customers,
      legalEntityQuery: { getIssuerSnapshot: async () => null },
      paymentMethodQuery: { getPaymentMethodSnapshot: async () => null },
      accounting: { assertCorrectionAllowed: async () => undefined },
    });
  });

  it("creates a draft invoice with totals", async () => {
    const result = await useCase.execute(
      {
        customerPartyId: "cust-1",
        currency: "USD",
        lineItems: [{ description: "Work", qty: 2, unitPriceCents: 500 }],
      },
      { tenantId: "tenant-1", workspaceId: "tenant-1" }
    );

    const dto = unwrap(result).invoice;
    expect(dto.status).toBe("DRAFT");
    expect(dto.totals.totalCents).toBe(1000);
    expect(repo.invoices).toHaveLength(1);
  });

  it("fails when customer snapshot is missing", async () => {
    customers.snapshots = {};
    const result = await useCase.execute(
      {
        customerPartyId: "cust-2",
        currency: "USD",
        lineItems: [{ description: "Work", qty: 1, unitPriceCents: 500 }],
      },
      { tenantId: "tenant-1", workspaceId: "tenant-1" }
    );

    expect(isErr(result)).toBe(true);
    if (isErr(result)) {
      expect(result.error).toBeInstanceOf(NotFoundError);
    }
  });

  it.each([
    { name: "inherits an omitted service period", input: {}, expected: originalPeriod },
    {
      name: "honors an explicit null service period",
      input: { servicePeriod: null },
      expected: null,
    },
    {
      name: "keeps an explicit replacement",
      input: { servicePeriod: revisedPeriod },
      expected: revisedPeriod,
    },
  ])("on a correction, $name", async ({ input, expected }) => {
    const now = new Date("2025-01-01T00:00:00.000Z");
    const original = InvoiceAggregate.createDraft({
      id: "original",
      tenantId: "workspace-1",
      customerPartyId: "cust-1",
      currency: "USD",
      servicePeriod: {
        startDate: parseLocalDate(originalPeriod.startDate),
        endDate: parseLocalDate(originalPeriod.endDate),
      },
      lineItems: [{ id: "original-line", description: "Work", qty: 1, unitPriceCents: 500 }],
      createdAt: now,
    });
    original.finalize("INV-ORIGINAL", now, now, { name: "Acme" });
    original.cancel(now);
    repo.invoices.push(original);

    const result = unwrap(
      await useCase.execute(
        {
          customerPartyId: "cust-1",
          currency: "USD",
          correctsInvoiceId: original.id,
          lineItems: [{ description: "Corrected work", qty: 1, unitPriceCents: 500 }],
          ...input,
        },
        { tenantId: "tenant-1", workspaceId: "workspace-1" }
      )
    );

    expect(result.invoice.servicePeriod).toEqual(expected);
    expect(original.servicePeriod).toEqual(originalPeriod);
  });
});
