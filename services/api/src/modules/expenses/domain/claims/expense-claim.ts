import type {
  ExpenseClaimAllocationLabel,
  ExpenseClaimDraft,
  ExpenseClaimEvent,
  ExpenseClaimReceipt,
  ExpenseClaimStatus,
  ExpenseClaimSubmission,
} from "@corely/contracts";
import { MAX_EXPENSE_CLAIM_RECEIPTS, SubmitExpenseClaimDraftSchema } from "@corely/contracts";

export interface ExpenseClaimRecord {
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
  | "history_limit";

/** A deterministic claim rule refused the command. */
export class ClaimRuleError extends Error {
  constructor(readonly code: ClaimRuleCode) {
    super(code);
  }
}

const MAX_HISTORY = 250;
const DAY_MS = 86_400_000;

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

function advance(claim: ExpenseClaimRecord, now: string): ExpenseClaimRecord {
  return { ...claim, version: claim.version + 1, updatedAt: now };
}

export function appendEvent(
  claim: ExpenseClaimRecord,
  event: Omit<ExpenseClaimEvent, "version">
): ExpenseClaimEvent[] {
  if (claim.history.length >= MAX_HISTORY) {
    throw new ClaimRuleError("history_limit");
  }
  return [...claim.history, { ...event, version: claim.version }];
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
  allocationLabels: ExpenseClaimAllocationLabel[],
  now: string
): ExpenseClaimRecord {
  assertEditable(claim);
  const draft = SubmitExpenseClaimDraftSchema.parse(claim.draft);
  const { merchant, expenseDate, amountCents, currency, category, purpose, allocation } = draft;
  if (!expenseDate || !amountCents || !category) {
    // Narrowing only: the schema above reports these with their field names.
    throw new ClaimRuleError("not_editable");
  }
  // The employee can be ahead of UTC; a later date cannot be today anywhere.
  if (expenseDate > new Date(Date.parse(now) + (14 / 24) * DAY_MS).toISOString().slice(0, 10)) {
    throw new ClaimRuleError("future_date");
  }
  const missingReceiptReason = claim.receipts.length ? null : draft.missingReceiptReason;
  if (!claim.receipts.length && !missingReceiptReason) {
    throw new ClaimRuleError("receipt_required");
  }
  const next = advance(claim, now);
  return {
    ...next,
    draft,
    status: "SUBMITTED",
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
          allocation,
          missingReceiptReason,
        },
        allocationLabels,
        receipts: claim.receipts,
      },
    ],
    history: appendEvent(next, { action: "SUBMIT", at: now, note: null }),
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
    history: appendEvent(next, { action: "RECALL", at: now, note: null }),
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
    history: appendEvent(next, { action: "WITHDRAW", at: now, note: null }),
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
