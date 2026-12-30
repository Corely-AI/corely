import type {
  DecideExpenseClaim,
  ExpenseClaimAllocationLabel,
  ExpenseClaimDraft,
  ExpenseClaimEvent,
  ExpenseClaimException,
  ExpenseClaimExportLineType,
  ExpenseClaimReceipt,
  ExpenseClaimReimbursement,
  ExpenseClaimStatus,
  ExpenseClaimSubmission,
} from "@corely/contracts";
import { MAX_EXPENSE_CLAIM_RECEIPTS, SubmitExpenseClaimDraftSchema } from "@corely/contracts";

export type ClaimApproval = { policyId: string; reviewerUserId: string };

/** What earlier export batches already contain about the claim. */
export type ExportedClaimLine = {
  lineId: string;
  batchId: string;
  batchNumber: number;
  at: string;
  submissionNumber: number;
  type: ExpenseClaimExportLineType;
  reimbursementId: string | null;
  reversesLineId: string | null;
};

export interface ExpenseClaimRecord {
  routedDocument?: boolean;
  id: string;
  claimantUserId: string;
  staffId: string;
  employeeName: string;
  status: ExpenseClaimStatus;
  version: number;
  draft: ExpenseClaimDraft;
  receipts: ExpenseClaimReceipt[];
  submissions: ExpenseClaimSubmission[];
  history: ExpenseClaimEvent[];
  /** The approval policy and reviewer that received the current submission. */
  approval: ClaimApproval | null;
  reimbursements: ExpenseClaimReimbursement[];
  exportedLines: ExportedClaimLine[];
  createdAt: string;
  updatedAt: string;
}

export type ClaimRuleCode =
  | "stale_version"
  | "not_editable"
  | "not_recallable"
  | "not_withdrawable"
  | "receipt_limit"
  | "receipt_duplicate"
  | "receipt_missing"
  | "receipt_required"
  | "future_date"
  | "over_limit"
  | "not_decidable"
  | "self_approval"
  | "note_required"
  | "exceptions_not_accepted"
  | "currency_locked"
  | "not_approved"
  | "own_bookkeeping"
  | "reimbursement_exceeds"
  | "reimbursement_duplicate"
  | "reimbursement_missing"
  | "reimbursement_voided"
  | "history_limit";

/** A deterministic claim rule refused the command. */
export class ClaimRuleError extends Error {
  constructor(readonly code: ClaimRuleCode) {
    super(code);
  }
}

const MAX_HISTORY = 250;
const DAY_MS = 86_400_000;

/** People can be ahead of UTC; a later date cannot be today anywhere. */
export const isFutureDate = (date: string, now: string) =>
  date > new Date(Date.parse(now) + (14 / 24) * DAY_MS).toISOString().slice(0, 10);

export const isEditable = (status: ExpenseClaimStatus) =>
  status === "DRAFT" || status === "RETURNED";

export const lastSubmission = (claim: Pick<ExpenseClaimRecord, "submissions">) =>
  claim.submissions.at(-1) ?? null;

export function assertVersion(claim: ExpenseClaimRecord, version: number) {
  if (claim.version !== version) {
    throw new ClaimRuleError("stale_version");
  }
}

function assertEditable(claim: ExpenseClaimRecord) {
  if (!isEditable(claim.status)) {
    throw new ClaimRuleError("not_editable");
  }
}

export function advance(claim: ExpenseClaimRecord, now: string): ExpenseClaimRecord {
  return { ...claim, version: claim.version + 1, updatedAt: now };
}

export function appendEvent(
  claim: ExpenseClaimRecord,
  event: Pick<ExpenseClaimEvent, "action" | "at"> & Partial<ExpenseClaimEvent>
): ExpenseClaimEvent[] {
  if (claim.history.length >= MAX_HISTORY) {
    throw new ClaimRuleError("history_limit");
  }
  return [
    ...claim.history,
    { note: null, actorName: null, acceptedExceptions: [], ...event, version: claim.version },
  ];
}

export function updateDraft(
  claim: ExpenseClaimRecord,
  draft: ExpenseClaimDraft,
  now: string
): ExpenseClaimRecord {
  assertEditable(claim);
  return { ...advance(claim, now), draft };
}

export function assertCanAddReceipt(claim: ExpenseClaimRecord, sha256: string) {
  assertEditable(claim);
  if (claim.receipts.length >= MAX_EXPENSE_CLAIM_RECEIPTS) {
    throw new ClaimRuleError("receipt_limit");
  }
  if (claim.receipts.some((receipt) => receipt.sha256 === sha256)) {
    throw new ClaimRuleError("receipt_duplicate");
  }
}

export function addReceipt(
  claim: ExpenseClaimRecord,
  receipt: ExpenseClaimReceipt,
  now: string
): ExpenseClaimRecord {
  assertCanAddReceipt(claim, receipt.sha256);
  return { ...advance(claim, now), receipts: [...claim.receipts, receipt] };
}

/** Detaches a receipt from the working copy. Submitted copies keep their own reference. */
export function removeReceipt(
  claim: ExpenseClaimRecord,
  receiptId: string,
  now: string
): ExpenseClaimRecord {
  assertEditable(claim);
  const receipts = claim.receipts.filter(({ id }) => id !== receiptId);
  if (receipts.length === claim.receipts.length) {
    throw new ClaimRuleError("receipt_missing");
  }
  return { ...advance(claim, now), receipts };
}

/**
 * Freeze the current draft as the next submission. The stored copy never changes afterwards, so
 * later corrections always appear as a new numbered submission.
 */
export function submitClaim(
  claim: ExpenseClaimRecord,
  {
    allocationLabels,
    approval,
    limitCents,
  }: {
    allocationLabels: ExpenseClaimAllocationLabel[];
    approval: ClaimApproval;
    limitCents: number | null;
  },
  now: string
): ExpenseClaimRecord {
  assertEditable(claim);
  if (approval.reviewerUserId === claim.claimantUserId) {
    throw new ClaimRuleError("self_approval");
  }
  const draft = SubmitExpenseClaimDraftSchema.parse(claim.draft);
  const { merchant, expenseDate, amountCents, currency, category, purpose, allocation } = draft;
  if (!expenseDate || !amountCents || !category) {
    // Narrowing only: the schema above reports these with their field names.
    throw new ClaimRuleError("not_editable");
  }
  if (isFutureDate(expenseDate, now)) {
    throw new ClaimRuleError("future_date");
  }
  // Payments already made can only be compared with a claim in the same currency.
  if (claim.reimbursements.some((paid) => !paid.voided && paid.currency !== currency)) {
    throw new ClaimRuleError("currency_locked");
  }
  const missingReceiptReason = claim.receipts.length ? null : draft.missingReceiptReason;
  if (!claim.receipts.length && !missingReceiptReason) {
    throw new ClaimRuleError("receipt_required");
  }
  const exceptions: ExpenseClaimException[] = [];
  if (missingReceiptReason) {
    exceptions.push({ code: "MISSING_RECEIPT", reason: missingReceiptReason, limitCents: null });
  }
  if (limitCents !== null && amountCents > limitCents) {
    if (!draft.overLimitReason) {
      throw new ClaimRuleError("over_limit");
    }
    exceptions.push({ code: "OVER_LIMIT", reason: draft.overLimitReason, limitCents });
  }
  const next = advance(claim, now);
  return {
    ...next,
    draft,
    status: "SUBMITTED",
    approval,
    submissions: [
      ...claim.submissions,
      {
        number: claim.submissions.length + 1,
        version: next.version,
        submittedAt: now,
        facts: {
          merchant,
          expenseDate,
          amountCents,
          currency,
          category,
          purpose,
          ...(draft.mealDetails ? { mealDetails: draft.mealDetails } : {}),
          allocation,
          missingReceiptReason,
        },
        allocationLabels,
        receipts: claim.receipts,
        exceptions,
      },
    ],
    history: appendEvent(next, { action: "SUBMIT", at: now }),
  };
}

/** The employee takes back an undecided submission to correct it. */
export function recallClaim(claim: ExpenseClaimRecord, now: string): ExpenseClaimRecord {
  if (claim.status !== "SUBMITTED") {
    throw new ClaimRuleError("not_recallable");
  }
  const next = advance(claim, now);
  return {
    ...next,
    status: "DRAFT",
    approval: null,
    history: appendEvent(next, { action: "RECALL", at: now }),
  };
}

export function withdrawClaim(claim: ExpenseClaimRecord, now: string): ExpenseClaimRecord {
  if (!isEditable(claim.status)) {
    throw new ClaimRuleError("not_withdrawable");
  }
  const next = advance(claim, now);
  return {
    ...next,
    status: "WITHDRAWN",
    history: appendEvent(next, { action: "WITHDRAW", at: now }),
  };
}

const DECIDED = { APPROVE: "APPROVED", RETURN: "RETURNED", REJECT: "REJECTED" } as const;

/**
 * Record the assigned reviewer's decision on the current submission. Approval accepts the claim;
 * it does not reimburse it, post it or say anything about tax.
 */
export function decideClaim(
  claim: ExpenseClaimRecord,
  { decision, note, acceptedExceptions }: Omit<DecideExpenseClaim, "version">,
  reviewer: { userId: string; name: string | null },
  now: string
): ExpenseClaimRecord {
  if (claim.claimantUserId === reviewer.userId) {
    throw new ClaimRuleError("self_approval");
  }
  if (claim.status !== "SUBMITTED" || claim.approval?.reviewerUserId !== reviewer.userId) {
    throw new ClaimRuleError("not_decidable");
  }
  if (decision !== "APPROVE" && !note) {
    throw new ClaimRuleError("note_required");
  }
  const open = lastSubmission(claim)?.exceptions.map(({ code }) => code) ?? [];
  if (decision === "APPROVE" && open.some((code) => !acceptedExceptions.includes(code))) {
    throw new ClaimRuleError("exceptions_not_accepted");
  }
  const next = advance(claim, now);
  return {
    ...next,
    status: DECIDED[decision],
    history: appendEvent(next, {
      action: decision,
      at: now,
      note,
      actorName: reviewer.name,
      acceptedExceptions: decision === "APPROVE" ? open : [],
    }),
  };
}

/** Receipts stay readable while the working copy or any submission still refers to them. */
export function findReceipt(
  claim: ExpenseClaimRecord,
  receiptId: string,
  includeWorkingCopy: boolean
): ExpenseClaimReceipt | null {
  return (
    [
      ...(includeWorkingCopy ? claim.receipts : []),
      ...claim.submissions.flatMap((submission) => submission.receipts),
    ].find(({ id }) => id === receiptId) ?? null
  );
}
