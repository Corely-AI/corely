import { parseLocalDate } from "@corely/kernel";
import { describe, expect, it } from "vitest";
import type { BillPayment } from "./purchasing.types";
import { VendorBillAggregate } from "./vendor-bill.aggregate";

const now = new Date("2026-12-01T09:00:00Z");

const postedBill = () => {
  const bill = VendorBillAggregate.createDraft({
    id: "bill-1",
    tenantId: "tenant-1",
    supplierPartyId: "supplier-1",
    billNumber: "DE-1",
    billDate: parseLocalDate("2026-11-20"),
    dueDate: parseLocalDate("2026-12-31"),
    currency: "EUR",
    lineItems: [{ id: "line-1", description: "Beratung", quantity: 1, unitCostCents: 10_000 }],
    now,
  });
  bill.approve(now, now);
  bill.post(now, now);
  return bill;
};

const payment = (id: string, amountCents: number): BillPayment => ({
  id,
  vendorBillId: "bill-1",
  amountCents,
  currency: "EUR",
  paymentDate: parseLocalDate("2026-11-25"),
  method: "BANK_TRANSFER",
  recordedAt: now,
  journalEntryId: `journal-${id}`,
});

const reversal = (id: string) => ({
  reversedAt: now,
  reversalJournalEntryId: `reversal-${id}`,
  reason: "Booked to the wrong bill",
});

describe("VendorBillAggregate payment reversal", () => {
  it("restores the balance and status as payments are reversed", () => {
    const bill = postedBill();
    bill.addPayment(payment("p1", 4_000), now);
    bill.addPayment(payment("p2", 6_000), now);
    expect(bill.status).toBe("PAID");

    bill.reversePayment("p2", reversal("p2"), now);
    expect(bill.status).toBe("PARTIALLY_PAID");
    expect(bill.totals).toMatchObject({ paidCents: 4_000, dueCents: 6_000 });
    expect(bill.payments.find(({ id }) => id === "p2")).toMatchObject({
      reversalJournalEntryId: "reversal-p2",
      reversalReason: "Booked to the wrong bill",
    });

    bill.reversePayment("p1", reversal("p1"), now);
    expect(bill.status).toBe("POSTED");
    expect(bill.totals).toMatchObject({ paidCents: 0, dueCents: 10_000 });
    expect(bill.payments).toHaveLength(2);
    expect(bill.hasActivePayments()).toBe(false);
  });

  it("refuses unknown, already reversed and unpaid-bill reversals", () => {
    const bill = postedBill();
    expect(() => bill.reversePayment("p1", reversal("p1"), now)).toThrow(/paid or partially paid/);
    bill.addPayment(payment("p1", 4_000), now);
    expect(() => bill.reversePayment("missing", reversal("missing"), now)).toThrow(
      /does not belong/
    );
    bill.addPayment(payment("p2", 1_000), now);
    bill.reversePayment("p1", reversal("p1"), now);
    expect(() => bill.reversePayment("p1", reversal("p1"), now)).toThrow(/already been reversed/);
  });

  it("voids a posted bill by reversal only once every payment is reversed", () => {
    const bill = postedBill();
    bill.addPayment(payment("p1", 10_000), now);
    expect(() => bill.voidPostedByReversal(now, now)).toThrow(/without payments/);

    bill.reversePayment("p1", reversal("p1"), now);
    bill.voidPostedByReversal(now, now);
    expect(bill.status).toBe("VOID");
  });

  it("lets a reversed payment be replaced by a new one", () => {
    const bill = postedBill();
    bill.addPayment(payment("p1", 10_000), now);
    bill.reversePayment("p1", reversal("p1"), now);
    bill.addPayment(payment("p2", 10_000), now);
    expect(bill.status).toBe("PAID");
    expect(bill.totals).toMatchObject({ paidCents: 10_000, dueCents: 0 });
  });
});
