import {
  normalizeBudgetCategory,
  type BudgetBillSpend,
  type BudgetSpendIssue,
  type BudgetUtilization,
} from "@corely/contracts";
import type {
  VendorBillSpend,
  VendorBillSpendSnapshot,
} from "../../purchasing/vendor-bill-spend.public";

function classify(bill: VendorBillSpend): BudgetBillSpend | BudgetSpendIssue {
  if (!bill.billDate) {
    return "missingDate";
  }
  if (
    bill.currency !== "EUR" ||
    bill.amountScale !== null ||
    bill.payments.some(({ currency }) => currency !== "EUR")
  ) {
    return "unsupportedCurrency";
  }
  if (bill.possibleDuplicateOfBillId) {
    return "possibleDuplicate";
  }
  let actualCents = 0;
  const payments: BudgetBillSpend["payments"] = [];
  for (const payment of bill.payments) {
    const { amountCents } = payment;
    if (amountCents === null || amountCents <= 0) {
      return "unreconciled";
    }
    actualCents += amountCents;
    payments.push({ id: payment.id, date: payment.date, amountCents });
  }
  if (
    !bill.amounts ||
    bill.amounts.due < 0 ||
    !Number.isSafeInteger(actualCents + bill.amounts.due) ||
    bill.amounts.paid !== actualCents ||
    bill.amounts.payable !== actualCents + bill.amounts.due
  ) {
    return "unreconciled";
  }
  const categories = new Set(bill.categories.map((value) => normalizeBudgetCategory(value ?? "")));
  const category = categories.size === 1 ? [...categories][0] || null : null;
  return {
    billId: bill.id,
    billNumber: bill.billNumber,
    billDate: bill.billDate,
    category,
    committedCents: bill.amounts.due,
    actualCents,
    payments,
  };
}

export function projectBudgetUtilization(source: VendorBillSpendSnapshot): BudgetUtilization {
  if (source.status === "unavailable") {
    return source;
  }
  const bills: BudgetBillSpend[] = [];
  const excluded: { billId: string; reason: BudgetSpendIssue }[] = [];
  let committedCents = 0;
  let actualCents = 0;
  for (const bill of source.bills) {
    const result = classify(bill);
    if (typeof result === "string") {
      excluded.push({ billId: bill.id, reason: result });
    } else {
      bills.push(result);
      committedCents += result.committedCents;
      actualCents += result.actualCents;
    }
  }
  if (!Number.isSafeInteger(committedCents + actualCents)) {
    return { status: "unavailable", reason: "sourceLimit" };
  }
  return {
    status: "available",
    observedAt: source.observedAt,
    currency: "EUR",
    committedCents,
    actualCents,
    bills,
    excluded,
  };
}
