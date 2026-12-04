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

it.each(["invoice change", "route remount"])(
  "reuses the settlement key after an unknown outcome and a balance refresh on %s",
  async (navigation) => {
    let finishStale!: () => void;
    let failCurrent!: (error: Error) => void;
    const staleResponse = new Promise<void>((resolve) => (finishStale = resolve));
    const currentResponse = new Promise<void>((_resolve, reject) => (failCurrent = reject));
    recordPayment
      .mockReturnValueOnce(staleResponse)
      .mockReturnValueOnce(currentResponse)
      .mockResolvedValue(undefined);
    const client = new QueryClient();
    const renderSettlement = () =>
      renderHook(({ currentInvoice }) => useInvoiceSettlement(currentInvoice), {
        initialProps: { currentInvoice: invoice },
        wrapper: ({ children }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      });
    let hook = renderSettlement();
    const openForPartialPayment = () => {
      act(() => hook.result.current.openDialog());
      act(() => hook.result.current.dialogProps.onPaymentAmountChange("0.60"));
    };
    const save = () => {
      let resultPromise!: Promise<void>;
      act(() => {
        resultPromise = hook.result.current.dialogProps.onSave();
      });
      return resultPromise;
    };

    openForPartialPayment();
    const firstSave = save();
    if (navigation === "route remount") {
      hook.unmount();
      hook = renderSettlement();
    } else {
      hook.rerender({ currentInvoice: { ...invoice, id: "invoice-2" } });
      hook.rerender({ currentInvoice: invoice });
    }
    openForPartialPayment();
    const secondSave = save();

    const key = recordPayment.mock.calls[0][0].idempotencyKey;
    expect(recordPayment.mock.calls[1][0].idempotencyKey).toBe(key);
    await act(async () => {
      finishStale();
      await firstSave;
    });
    await act(async () => {
      failCurrent(new Error("Response lost"));
      await secondSave;
    });
    expect(hook.result.current.dialogProps.open).toBe(true);

    hook.rerender({
      currentInvoice: { ...invoice, totals: { ...invoice.totals, dueCents: 40, paidCents: 60 } },
    });
    await act(async () => {
      await hook.result.current.dialogProps.onSave();
    });
    expect(recordPayment).toHaveBeenCalledTimes(3);
    expect(recordPayment.mock.calls[2][0].idempotencyKey).toBe(key);
    expect(hook.result.current.dialogProps.open).toBe(false);

    openForPartialPayment();
    await act(async () => {
      await hook.result.current.dialogProps.onSave();
    });
    expect(recordPayment).toHaveBeenCalledTimes(3);

    hook.rerender({ currentInvoice: invoice });
    await act(async () => {
      await hook.result.current.dialogProps.onSave();
    });
    expect(recordPayment).toHaveBeenCalledTimes(4);
    expect(recordPayment.mock.calls[3][0].idempotencyKey).not.toBe(key);
  }
);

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

afterEach(() => {
  cleanup();
  recordPayment.mockReset();
});

it("keeps the VND settlement amount in whole đồng, including amounts beyond Int32", async () => {
  const total = 2_500_000_001;
  const client = new QueryClient();
  recordPayment.mockResolvedValue(undefined);
  const { result } = renderHook(
    () =>
      useInvoiceSettlement({
        ...invoice,
        currency: "VND",
        totals: { ...invoice.totals, subtotalCents: total, totalCents: total, dueCents: total },
      }),
    {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    }
  );

  act(() => result.current.openDialog());
  expect(result.current.dialogProps.paymentAmount).toBe("2500000001");
  act(() => result.current.dialogProps.onPaymentAmountChange("12345.01"));
  await act(() => result.current.dialogProps.onSave());
  expect(recordPayment).not.toHaveBeenCalled();

  act(() => result.current.dialogProps.onPaymentAmountChange("2500000001"));
  await act(() => result.current.dialogProps.onSave());
  expect(recordPayment).toHaveBeenCalledTimes(1);
  expect(recordPayment).toHaveBeenCalledWith(expect.objectContaining({ amountCents: total }));
});

it("uses a fresh key after a confirmed settlement while an older response remains pending", async () => {
  let finishOlder!: () => void;
  let failNewReceipt!: (error: Error) => void;
  recordPayment
    .mockReturnValueOnce(new Promise<void>((resolve) => (finishOlder = resolve)))
    .mockResolvedValueOnce(undefined)
    .mockReturnValueOnce(new Promise<void>((_resolve, reject) => (failNewReceipt = reject)))
    .mockResolvedValueOnce(undefined);
  const client = new QueryClient();
  const { result, rerender } = renderHook(({ current }) => useInvoiceSettlement(current), {
    initialProps: { current: invoice },
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  const openForPartialPayment = () => {
    act(() => result.current.openDialog());
    act(() => result.current.dialogProps.onPaymentAmountChange("0.25"));
  };

  openForPartialPayment();
  let olderSave!: Promise<void>;
  act(() => {
    olderSave = result.current.dialogProps.onSave();
  });
  rerender({ current: { ...invoice, id: "invoice-2" } });
  rerender({ current: invoice });
  openForPartialPayment();
  await act(() => result.current.dialogProps.onSave());
  const originalKey = recordPayment.mock.calls[0][0].idempotencyKey;
  expect(recordPayment.mock.calls[1][0].idempotencyKey).toBe(originalKey);
  expect(result.current.dialogProps.open).toBe(false);

  rerender({ current: { ...invoice, totals: { ...invoice.totals, paidCents: 25, dueCents: 75 } } });
  openForPartialPayment();
  let newSave!: Promise<void>;
  act(() => {
    newSave = result.current.dialogProps.onSave();
  });
  const newKey = recordPayment.mock.calls[2][0].idempotencyKey;
  expect(newKey).not.toBe(originalKey);

  await act(async () => {
    finishOlder();
    await olderSave;
    failNewReceipt(new Error("Response lost"));
    await newSave;
  });
  expect(result.current.dialogProps.open).toBe(true);
  await act(() => result.current.dialogProps.onSave());
  expect(recordPayment).toHaveBeenCalledTimes(4);
  expect(recordPayment.mock.calls[3][0].idempotencyKey).toBe(newKey);
});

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
