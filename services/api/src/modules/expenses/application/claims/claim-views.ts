import type { ExpenseClaim, ExpenseClaimSummary } from "@corely/contracts";
import {
  exportState,
  reimbursementBalance,
  wasApproved,
} from "../../domain/claims/claim-bookkeeping";
import {
  isEditable,
  lastSubmission,
  type ExpenseClaimRecord,
} from "../../domain/claims/expense-claim";
import { EXPENSE_CLAIM_PERMISSIONS } from "../../expenses.permissions";
import type { ClaimAuthorization } from "./claim-access.service";

/** The assigned reviewer sees a claim once submitted, never an own claim or a private draft. */
export function isReviewable(claim: ExpenseClaimRecord, auth: ClaimAuthorization) {
  return (
    auth.can(EXPENSE_CLAIM_PERMISSIONS.review) &&
    claim.approval?.reviewerUserId === auth.userId &&
    claim.claimantUserId !== auth.userId &&
    claim.status !== "DRAFT" &&
    claim.status !== "WITHDRAWN"
  );
}

/** Bookkeepers see a claim from its first approval on, including later corrections. */
export function isBookkept(claim: ExpenseClaimRecord, auth: ClaimAuthorization) {
  return auth.can(EXPENSE_CLAIM_PERMISSIONS.bookkeeping) && wasApproved(claim);
}

export function isVisible(claim: ExpenseClaimRecord, auth: ClaimAuthorization) {
  const own = claim.claimantUserId === auth.userId && auth.can(EXPENSE_CLAIM_PERMISSIONS.submit);
  return own || isReviewable(claim, auth) || isBookkept(claim, auth);
}

/** Unsubmitted corrections are shown to the claimant only. Everyone else sees the last submission. */
export function summarizeClaim(
  claim: ExpenseClaimRecord,
  auth: ClaimAuthorization
): ExpenseClaimSummary {
  const submission = lastSubmission(claim);
  const isOwn = claim.claimantUserId === auth.userId;
  const working = isOwn && (isEditable(claim.status) || claim.status === "WITHDRAWN");
  const bookkept = isBookkept(claim, auth);
  const paid = (isOwn || bookkept) && wasApproved(claim);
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
    reimbursementState: paid ? reimbursementBalance(claim).state : null,
    exportState: bookkept ? exportState(claim) : null,
  };
}

function bookkeepingView(
  claim: ExpenseClaimRecord,
  auth: ClaimAuthorization
): ExpenseClaim["bookkeeping"] {
  const bookkept = isBookkept(claim, auth);
  if (!bookkept && !(claim.claimantUserId === auth.userId && wasApproved(claim))) {
    return null;
  }
  const { state, ...balance } = reimbursementBalance(claim);
  const batches = new Map(
    claim.exportedLines.map(({ batchId, batchNumber: number, at }) => [
      batchId,
      { batchId, number, at },
    ])
  );
  return {
    ...balance,
    reimbursementState: state,
    reimbursements:
      bookkept && claim.claimantUserId !== auth.userId
        ? claim.reimbursements
        : claim.reimbursements.map(
            ({ recordedByUserId: _recordedByUserId, ...payment }) => payment
          ),
    exportState: bookkept ? exportState(claim) : null,
    exports: bookkept ? [...batches.values()] : [],
  };
}

export function projectClaim(
  claim: ExpenseClaimRecord,
  auth: ClaimAuthorization,
  reviewer: ExpenseClaim["reviewer"]
): ExpenseClaim {
  const isOwn = claim.claimantUserId === auth.userId;
  const canWrite = isOwn && auth.can(EXPENSE_CLAIM_PERMISSIONS.submit);
  const editable = canWrite && isEditable(claim.status);
  const canBookkeep = !isOwn && isBookkept(claim, auth);
  const bookkeeping = bookkeepingView(claim, auth);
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
    submissions:
      isOwn || isReviewable(claim, auth)
        ? claim.submissions
        : claim.submissions.map(
            ({ facts: { mealDetails: _privateMeal, ...facts }, ...submission }) => ({
              ...submission,
              facts,
            })
          ),
    history: claim.history,
    reviewer,
    bookkeeping,
    actions: {
      canEdit: editable,
      canSubmit: editable,
      canRecall: canWrite && claim.status === "SUBMITTED",
      canWithdraw: editable,
      canDecide: claim.status === "SUBMITTED" && isReviewable(claim, auth),
      canReimburse:
        canBookkeep && claim.status === "APPROVED" && (bookkeeping?.outstandingCents ?? 0) > 0,
      canVoidReimbursement: canBookkeep,
      canReopen: canBookkeep && claim.status === "APPROVED",
    },
  };
}
