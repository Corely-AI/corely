import type { ExpenseClaim, ExpenseClaimSummary } from "@corely/contracts";
import {
  isEditable,
  lastSubmission,
  type ExpenseClaimRecord,
} from "../../domain/claims/expense-claim";
import { EXPENSE_CLAIM_PERMISSIONS } from "../../expenses.permissions";
import type { ClaimAuthorization } from "./claim-access.service";

/** Reviewers see claims once submitted, never their own and never private drafts. */
export function isReviewable(claim: ExpenseClaimRecord, auth: ClaimAuthorization) {
  return (
    auth.can(EXPENSE_CLAIM_PERMISSIONS.review) &&
    claim.claimantUserId !== auth.userId &&
    claim.status !== "DRAFT" &&
    claim.status !== "WITHDRAWN"
  );
}

/** Unsubmitted corrections are shown to the claimant only. Everyone else sees the last submission. */
export function summarizeClaim(
  claim: ExpenseClaimRecord,
  auth: ClaimAuthorization
): ExpenseClaimSummary {
  const submission = lastSubmission(claim);
  const isOwn = claim.claimantUserId === auth.userId;
  const working = isOwn && (isEditable(claim.status) || claim.status === "WITHDRAWN");
  const { merchant, expenseDate, amountCents, currency } =
    working || !submission ? claim.draft : submission.facts;
  return {
    id: claim.id,
    status: claim.status,
    employeeName: claim.employeeName,
    merchant,
    expenseDate,
    amountCents,
    currency,
    submittedAt: submission?.submittedAt ?? null,
    updatedAt: claim.updatedAt,
  };
}

export function projectClaim(claim: ExpenseClaimRecord, auth: ClaimAuthorization): ExpenseClaim {
  const isOwn = claim.claimantUserId === auth.userId;
  const canWrite = isOwn && auth.can(EXPENSE_CLAIM_PERMISSIONS.submit);
  const editable = canWrite && isEditable(claim.status);
  return {
    id: claim.id,
    status: claim.status,
    version: claim.version,
    isOwn,
    employeeName: claim.employeeName,
    createdAt: claim.createdAt,
    updatedAt: claim.updatedAt,
    draft: isOwn ? claim.draft : null,
    receipts: isOwn ? claim.receipts : (lastSubmission(claim)?.receipts ?? []),
    submissions: claim.submissions,
    history: claim.history,
    actions: {
      canEdit: editable,
      canSubmit: editable,
      canRecall: canWrite && claim.status === "SUBMITTED",
      canWithdraw: editable,
    },
  };
}
