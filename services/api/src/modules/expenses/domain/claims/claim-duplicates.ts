import type { ExpenseClaimDuplicateReason } from "@corely/contracts";
import { nearbyDates, similarMerchant } from "../../../../shared/spend-safety/merchant-match";
export { nearbyDates, similarMerchant };

export type ComparableClaim = {
  merchant: string;
  expenseDate: string | null;
  amountCents: number | null;
  currency: string;
  sha256: string[];
};

/** Why two claims could be about the same expense. Equal amounts alone are not a reason. */
export function duplicateReasons(
  claim: ComparableClaim,
  other: ComparableClaim
): ExpenseClaimDuplicateReason[] {
  const reasons: ExpenseClaimDuplicateReason[] = [];
  if (claim.sha256.some((hash) => other.sha256.includes(hash))) {
    reasons.push("SAME_FILE");
  }
  if (
    claim.amountCents !== null &&
    claim.amountCents === other.amountCents &&
    claim.currency === other.currency &&
    claim.expenseDate !== null &&
    other.expenseDate !== null &&
    nearbyDates(claim.expenseDate).includes(other.expenseDate) &&
    similarMerchant(claim.merchant, other.merchant)
  ) {
    reasons.push("SAME_DETAILS");
  }
  return reasons;
}
