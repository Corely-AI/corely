import { useTranslation } from "react-i18next";
import {
  ExpenseClaimAllocationCode,
  ExpenseMealParticipantsRequiredCode,
  ExpenseMealCustomerUnavailableCode,
  ExpenseClaimCurrencyLockedCode,
  ExpenseClaimExceptionsCode,
  ExpenseClaimExportEmptyCode,
  ExpenseClaimFutureDateCode,
  ExpenseClaimOverLimitCode,
  ExpenseClaimReadingFailedCode,
  ExpenseClaimReceiptRequiredCode,
  ExpenseClaimReimbursementDuplicateCode,
  ExpenseClaimReimbursementExceedsCode,
  ExpenseClaimReviewerCode,
  ExpenseClaimRoutingMissingCode,
} from "@corely/contracts";
import strings from "./claims-copy.json";

export type ClaimsCopy = typeof strings.en;

export function useClaimsCopy(): { locale: string; copy: ClaimsCopy } {
  const { i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language ?? "en";
  const primary = locale.split("-")[0];
  return {
    locale,
    copy: primary === "de" ? strings.de : primary === "vi" ? strings.vi : strings.en,
  };
}

export function statusOf(error: unknown) {
  return typeof error === "object" && error !== null && "status" in error
    ? Number(error.status)
    : 0;
}

export function codeOf(error: unknown) {
  if (typeof error !== "object" || error === null || !("body" in error)) {
    return undefined;
  }
  const { body } = error;
  return typeof body === "object" && body !== null && "code" in body ? body.code : undefined;
}

/** Turn an API refusal into the next step for the employee. */
export function claimErrorText(error: unknown, copy: ClaimsCopy) {
  switch (codeOf(error)) {
    case ExpenseMealCustomerUnavailableCode:
      return copy.errors.customerUnavailable;
    case ExpenseMealParticipantsRequiredCode:
      return copy.errors.mealParticipants;
    case ExpenseClaimReceiptRequiredCode:
      return copy.errors.receiptRequired;
    case ExpenseClaimFutureDateCode:
      return copy.errors.futureDate;
    case ExpenseClaimAllocationCode:
      return copy.errors.allocation;
    case ExpenseClaimRoutingMissingCode:
      return copy.errors.routing;
    case ExpenseClaimOverLimitCode:
      return copy.errors.overLimit;
    case ExpenseClaimExceptionsCode:
      return copy.errors.exceptions;
    case ExpenseClaimReimbursementExceedsCode:
      return copy.errors.exceeds;
    case ExpenseClaimReimbursementDuplicateCode:
      return copy.errors.duplicate;
    case ExpenseClaimCurrencyLockedCode:
      return copy.errors.currencyLocked;
    case ExpenseClaimExportEmptyCode:
      return copy.errors.exportEmpty;
    case ExpenseClaimReadingFailedCode:
      return copy.errors.reading;
    case ExpenseClaimReviewerCode:
      return copy.errors.reviewer;
  }
  switch (statusOf(error)) {
    case 401:
    case 403:
    case 404:
      return copy.errors.denied;
    case 409:
      return copy.errors.stale;
    default:
      return copy.errors.generic;
  }
}

/** Calendar dates have no time zone, so they are formatted in UTC. */
export function formatLocalDate(date: string | null, locale: string) {
  return date
    ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
        new Date(`${date}T00:00:00Z`)
      )
    : "—";
}

export function formatInstant(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
    new Date(value)
  );
}
