import React from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { InvoiceDtoSchema } from "@corely/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { useInvoiceSettlement } from "./use-invoice-settlement";

const recordPayment = vi.hoisted(() => vi.fn());
vi.mock("../invoice-runtime", () => ({
  useInvoicesApi: () => ({ recordPayment }),
  useInvoiceKeys: () => ({ all: () => ["invoices"], detail: (id: string) => ["invoices", id] }),
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const invoice = InvoiceDtoSchema.parse({
  id: "invoice-1",
  tenantId: "workspace-a",
  status: "SENT",
  customerPartyId: "customer-1",
  currency: "EUR",
  createdAt: "2026-11-09T10:00:00Z",
  updatedAt: "2026-11-09T10:00:00Z",
  number: null,
  invoiceDate: null,
  dueDate: null,
  issuedAt: null,
  sentAt: null,
  lineItems: [],
  totals: {
    subtotalCents: 100,
    totalCents: 100,
    taxCents: 0,
    discountCents: 0,
    paidCents: 0,
    dueCents: 100,
  },
});

afterEach(cleanup);

it("isolates settlement fields and pending saves when Backoffice changes invoice", async () => {
  let complete!: () => void;
  recordPayment.mockReturnValueOnce(new Promise<void>((resolve) => (complete = resolve)));
  const client = new QueryClient();
  const { result, rerender } = renderHook(({ current }) => useInvoiceSettlement(current), {
    initialProps: { current: invoice },
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  act(() => result.current.openDialog());
  act(() => {
    result.current.dialogProps.onSettlementKindChange("credit");
    result.current.dialogProps.onCreditReferenceChange("CREDIT-1");
    result.current.dialogProps.onPaymentNoteChange("Note for first invoice");
  });
  let firstSave!: Promise<void>;
  act(() => {
    firstSave = result.current.dialogProps.onSave();
  });
  expect(result.current.dialogProps.isProcessing).toBe(true);

  rerender({ current: { ...invoice, id: "invoice-2" } });
  expect(result.current.dialogProps.open).toBe(false);
  act(() => result.current.openDialog());
  expect(result.current.dialogProps).toMatchObject({
    open: true,
    isProcessing: false,
    settlementKind: "payment",
    creditReference: "",
    paymentNote: "",
  });

  act(() => result.current.dialogProps.onPaymentNoteChange("Note for second invoice"));
  await act(async () => {
    complete();
    await firstSave;
  });
  expect(result.current.dialogProps).toMatchObject({
    open: true,
    paymentNote: "Note for second invoice",
  });
});
