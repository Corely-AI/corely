import {
  ExpenseClaimAmountSchema,
  ExpenseClaimCategorySchema,
  currencyMinorUnitDigits,
  localDateSchema,
  type ExpenseClaimReading,
} from "@corely/contracts";
import { isFutureDate } from "./expense-claim";

type RawField = { value: string | null; evidence: string | null; certain: boolean };

/** What the model says is printed on the receipt. Untrusted until it is checked below. */
export type RawReceiptReading = {
  isReceipt: boolean;
  merchant: RawField;
  date: RawField;
  total: RawField;
  currency: string | null;
  category: string | null;
};

const MAX_EVIDENCE = 200;
const MAX_MERCHANT = 160;

/** Symbols that stand for one currency only. "$" or "kr" could be several. */
const SYMBOLS: Record<string, string[]> = { EUR: ["€"], VND: ["₫", "đ"], GBP: ["£"] };

/** One line of plain text without control or invisible formatting characters. */
const plainText = (value: string | null, max: number) =>
  (value ?? "")
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
    .trim()
    .slice(0, max)
    .trim();
const squash = (value: string) => value.toLowerCase().replace(/[\s\u00a0\u202f]+/g, "");

/**
 * Convert a printed amount such as "1.234,56", "1,234.56" or "250.000 ₫" to minor units. The model
 * only copies the text; the number itself is always worked out here.
 */
export function parsePrintedAmount(
  text: string,
  currency: string
): { amountCents: number; ambiguous: boolean } | null {
  const compact = text.replace(/[^\d.,-]/g, "");
  const digits = currencyMinorUnitDigits(currency);
  const tail = /([.,])(\d+)$/.exec(compact);
  let whole = compact;
  let fraction = "";
  let ambiguous = false;
  if (tail) {
    const [, separator, end] = tail;
    const head = compact.slice(0, tail.index);
    if (digits > 0 && end.length === digits && !head.includes(separator)) {
      whole = head;
      fraction = end;
      ambiguous = digits === 3;
    } else {
      // "1.234" can be a thousand or a typing error when the currency has decimals.
      ambiguous = digits > 0;
    }
  }
  if (!/^(\d+|\d{1,3}(\.\d{3})+|\d{1,3}(,\d{3})+)$/.test(whole)) {
    return null;
  }
  const amount = ExpenseClaimAmountSchema.safeParse(
    Number(whole.replace(/[.,]/g, "") + fraction.padEnd(digits, "0"))
  );
  return amount.success ? { amountCents: amount.data, ambiguous } : null;
}

function readTotal({ total, currency: code }: RawReceiptReading): ExpenseClaimReading["total"] {
  const currency = code?.trim().toUpperCase() ?? "";
  const printed = plainText(total.value, MAX_EVIDENCE);
  const evidence = plainText(total.evidence, MAX_EVIDENCE);
  // Without the printed text there is nothing the employee could compare the amount with.
  if (!/^[A-Z]{3}$/.test(currency) || !printed || !squash(evidence).includes(squash(printed))) {
    return null;
  }
  const amount = parsePrintedAmount(printed, currency);
  if (!amount) {
    return null;
  }
  const currencyShown = [currency.toLowerCase(), ...(SYMBOLS[currency] ?? [])].some((mark) =>
    squash(evidence).includes(mark)
  );
  return {
    value: { amountCents: amount.amountCents, currency },
    evidence,
    needsCheck: !total.certain || amount.ambiguous || !currencyShown,
  };
}

const monthNames = (date: string) =>
  ["en", "de"].flatMap((locale) =>
    (["short", "long"] as const).map((month) =>
      new Intl.DateTimeFormat(locale, { month, timeZone: "UTC" })
        .format(new Date(`${date}T00:00:00Z`))
        .replace(".", "")
        .toLowerCase()
    )
  );

/** Whether day, month and year are all printed. One number cannot stand for two of them. */
function showsDate(evidence: string, date: string) {
  const [year, month, day] = date.split("-").map(Number);
  const numbers = evidence.match(/\d+/g)?.map(Number) ?? [];
  const take = (value: number) => {
    const index = numbers.indexOf(value);
    return index >= 0 && numbers.splice(index, 1).length > 0;
  };
  const words = evidence.toLowerCase().split(/[^\p{L}]+/u);
  return (
    (take(year) || take(year % 100)) &&
    take(day) &&
    (monthNames(date).some((name) => words.includes(name)) || take(month))
  );
}

function readDate({ date }: RawReceiptReading, now: string): ExpenseClaimReading["expenseDate"] {
  const value = localDateSchema.safeParse(date.value);
  const evidence = plainText(date.evidence, MAX_EVIDENCE);
  if (!value.success || !evidence || isFutureDate(value.data, now)) {
    return null;
  }
  // 03/04/2026 is March or April, depending on the country.
  const order = /\b(\d{1,2})[/-](\d{1,2})[/-]\d{2,4}\b/.exec(evidence);
  const ambiguous = Boolean(
    order && order[1] !== order[2] && Number(order[1]) <= 12 && Number(order[2]) <= 12
  );
  return {
    value: value.data,
    evidence,
    needsCheck: !date.certain || !showsDate(evidence, value.data) || ambiguous,
  };
}

function readMerchant({ merchant }: RawReceiptReading): ExpenseClaimReading["merchant"] {
  const value = plainText(merchant.value, MAX_MERCHANT);
  if (!value) {
    return null;
  }
  const evidence = plainText(merchant.evidence, MAX_EVIDENCE);
  return {
    value,
    evidence: evidence || null,
    needsCheck: !merchant.certain || !squash(evidence).includes(squash(value)),
  };
}

/** Turn the raw reading into suggestions. Anything that cannot be checked is dropped or marked. */
export function checkReading(
  raw: RawReceiptReading,
  now: string
): Omit<ExpenseClaimReading, "receiptId" | "readAt"> {
  if (!raw.isReceipt) {
    return { merchant: null, expenseDate: null, total: null, category: null };
  }
  const category = ExpenseClaimCategorySchema.safeParse(raw.category);
  return {
    merchant: readMerchant(raw),
    expenseDate: readDate(raw, now),
    total: readTotal(raw),
    // A category is a judgement, not a fact on the receipt.
    category: category.success ? { value: category.data, evidence: null, needsCheck: true } : null,
  };
}
