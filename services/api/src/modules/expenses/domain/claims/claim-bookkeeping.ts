import type {
  ExpenseClaimExportState,
  ExpenseClaimReimbursement,
  ExpenseClaimReimbursementState,
} from "@corely/contracts";
import { hasPendingExport } from "./claim-export";
import {
  ClaimRuleError,
  advance,
  appendEvent,
  isFutureDate,
  lastSubmission,
  type ExpenseClaimRecord,
} from "./expense-claim";

type Bookkeeper = { userId: string; name: string | null };

export const wasApproved = (claim: ExpenseClaimRecord) =>
  claim.history.some(({ action }) => action === "APPROVE");

/** Nobody records payments for, or reopens, their own claim. */
function assertNotOwn(claim: ExpenseClaimRecord, bookkeeper: Bookkeeper) {
  if (claim.claimantUserId === bookkeeper.userId) {
    throw new ClaimRuleError("own_bookkeeping");
  }
}

/** What was paid back compared with what the claim is worth now. Derived, never stored by hand. */
export function reimbursementBalance(claim: ExpenseClaimRecord) {
  const facts = lastSubmission(claim)?.facts;
  const closed = claim.status === "REJECTED" || claim.status === "WITHDRAWN";
  const owedCents = closed ? 0 : (facts?.amountCents ?? 0);
  const reimbursedCents = claim.reimbursements
    .filter(({ voided }) => !voided)
    .reduce((sum, { amountCents }) => sum + amountCents, 0);
  const outstandingCents = owedCents - reimbursedCents;
  const state: ExpenseClaimReimbursementState =
    outstandingCents < 0
      ? "EXCEEDED"
      : reimbursedCents === 0
        ? "OPEN"
        : outstandingCents > 0
          ? "PARTIAL"
          : "PAID";
  return { state, reimbursedCents, outstandingCents, currency: facts?.currency ?? "" };
}

export function exportState(claim: ExpenseClaimRecord): ExpenseClaimExportState {
  if (!claim.exportedLines.length) {
    return "NOT_EXPORTED";
  }
  return hasPendingExport(claim) ? "CHANGED" : "EXPORTED";
}

/** Record evidence of a payment made elsewhere. It never releases money. */
export function recordReimbursement(
  claim: ExpenseClaimRecord,
  evidence: Pick<
    ExpenseClaimReimbursement,
    "id" | "amountCents" | "paidOn" | "reference" | "method" | "note"
  >,
  bookkeeper: Bookkeeper,
  now: string
): ExpenseClaimRecord {
  assertNotOwn(claim, bookkeeper);
  const submission = lastSubmission(claim);
  if (claim.status !== "APPROVED" || !submission) {
    throw new ClaimRuleError("not_approved");
  }
  if (isFutureDate(evidence.paidOn, now)) {
    throw new ClaimRuleError("future_date");
  }
  const sameReference = evidence.reference.toLowerCase();
  if (
    claim.reimbursements.some(
      (paid) =>
        !paid.voided &&
        paid.reference.toLowerCase() === sameReference &&
        paid.paidOn === evidence.paidOn &&
        paid.amountCents === evidence.amountCents
    )
  ) {
    throw new ClaimRuleError("reimbursement_duplicate");
  }
  const { outstandingCents, currency } = reimbursementBalance(claim);
  if (evidence.amountCents > outstandingCents) {
    throw new ClaimRuleError("reimbursement_exceeds");
  }
  return {
    ...advance(claim, now),
    reimbursements: [
      ...claim.reimbursements,
      {
        ...evidence,
        submissionNumber: submission.number,
        currency,
        recordedAt: now,
        recordedByName: bookkeeper.name,
        recordedByUserId: bookkeeper.userId,
        voided: null,
      },
    ],
  };
}

/** A wrong entry stays visible with the reason it was voided. */
export function voidReimbursement(
  claim: ExpenseClaimRecord,
  reimbursementId: string,
  reason: string,
  bookkeeper: Bookkeeper,
  now: string
): ExpenseClaimRecord {
  assertNotOwn(claim, bookkeeper);
  const entry = claim.reimbursements.find(({ id }) => id === reimbursementId);
  if (!entry) {
    throw new ClaimRuleError("reimbursement_missing");
  }
  if (entry.voided) {
    throw new ClaimRuleError("reimbursement_voided");
  }
  return {
    ...advance(claim, now),
    reimbursements: claim.reimbursements.map((paid) =>
      paid === entry ? { ...paid, voided: { at: now, reason, byName: bookkeeper.name } } : paid
    ),
  };
}

/** Send an approved claim back for correction. It needs a new submission and a new approval. */
export function reopenClaim(
  claim: ExpenseClaimRecord,
  reason: string,
  bookkeeper: Bookkeeper,
  now: string
): ExpenseClaimRecord {
  assertNotOwn(claim, bookkeeper);
  if (claim.status !== "APPROVED") {
    throw new ClaimRuleError("not_approved");
  }
  const next = advance(claim, now);
  return {
    ...next,
    status: "RETURNED",
    approval: null,
    history: appendEvent(next, {
      action: "REOPEN",
      at: now,
      note: reason,
      actorName: bookkeeper.name,
    }),
  };
}
