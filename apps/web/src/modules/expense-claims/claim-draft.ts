import {
  ExpenseClaimDraftSchema,
  SubmitExpenseClaimDraftSchema,
  currencyMinorUnitDigits,
  type ExpenseClaimDraft,
} from "@corely/contracts";
import {
  formatMinorUnitDecimal,
  parseMinorUnitDecimal,
} from "@corely/web-shared/shared/lib/money-amount";

/** What the employee has typed. The amount stays text until it is valid for the currency. */
export type ClaimForm = Omit<
  ExpenseClaimDraft,
  "amountCents" | "missingReceiptReason" | "overLimitReason"
> & {
  amount: string;
  missingReceiptReason: string;
  overLimitReason: string;
};

export function emptyForm(currency: string | undefined): ClaimForm {
  return {
    merchant: "",
    expenseDate: null,
    amount: "",
    currency: currency ?? "EUR",
    category: null,
    purpose: "",
    allocation: [],
    paidPersonally: false,
    missingReceiptReason: "",
    overLimitReason: "",
  };
}

export function toForm({
  amountCents,
  missingReceiptReason,
  overLimitReason,
  ...draft
}: ExpenseClaimDraft) {
  return {
    ...draft,
    amount:
      amountCents === null
        ? ""
        : formatMinorUnitDecimal(amountCents, currencyMinorUnitDigits(draft.currency)),
    missingReceiptReason: missingReceiptReason ?? "",
    overLimitReason: overLimitReason ?? "",
  } satisfies ClaimForm;
}

/** The draft to save, or null while the amount does not fit the currency. */
export function toDraft({ amount, missingReceiptReason, overLimitReason, ...form }: ClaimForm) {
  const amountCents = amount.trim()
    ? parseMinorUnitDecimal(amount, currencyMinorUnitDigits(form.currency))
    : null;
  if (amountCents === undefined || amountCents === 0) {
    return null;
  }
  const draft = ExpenseClaimDraftSchema.safeParse({
    ...form,
    mealDetails:
      form.mealDetails?.participants || form.mealDetails?.customerPartyId
        ? form.mealDetails
        : undefined,
    allocation: form.allocation.filter(({ valueIds }) => valueIds.length > 0),
    amountCents,
    missingReceiptReason: missingReceiptReason.trim() || null,
    overLimitReason: overLimitReason.trim() || null,
  });
  return draft.success ? draft.data : null;
}

export const sameDraft = (left: ExpenseClaimDraft, right: ExpenseClaimDraft) =>
  JSON.stringify(ExpenseClaimDraftSchema.parse(left)) ===
  JSON.stringify(ExpenseClaimDraftSchema.parse(right));

/** Draft fields that still block submission, in form order. */
export function missingFields(draft: ExpenseClaimDraft) {
  const result = SubmitExpenseClaimDraftSchema.safeParse(draft);
  return result.success ? [] : [...new Set(result.error.issues.map(({ path }) => String(path[0])))];
}
