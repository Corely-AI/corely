import { randomUUID } from "node:crypto";
import type {
  ExpenseClaimExport,
  ExpenseClaimExportLine,
  ExpenseClaimReimbursement,
  ExpenseClaimSubmission,
} from "@corely/contracts";
import { lastSubmission, type ExpenseClaimRecord, type ExportedClaimLine } from "./expense-claim";

type LineDraft = Omit<ExpenseClaimExportLine, "id" | "number">;

const isReversed = (claim: ExpenseClaimRecord, line: ExportedClaimLine) =>
  claim.exportedLines.some(({ reversesLineId }) => reversesLineId === line.lineId);

/** The approval of one submission: the first decision after it was submitted. */
function approvalOf(claim: ExpenseClaimRecord, submission: ExpenseClaimSubmission) {
  const approval = claim.history.find(
    ({ action, version }) => version > submission.version && action !== "REOPEN"
  );
  return approval?.action === "APPROVE" ? approval : undefined;
}

/** Legacy payments have no submission number. Use the approval history at payment recording. */
export function paymentSubmission(claim: ExpenseClaimRecord, payment: ExpenseClaimReimbursement) {
  const recorded = claim.submissions.find(({ number }) => number === payment.submissionNumber);
  if (recorded) {
    return recorded;
  }
  const paidAt = Date.parse(payment.recordedAt);
  return (
    [...claim.submissions].reverse().find((submission) => {
      const approval = approvalOf(claim, submission);
      return approval && Date.parse(approval.at) <= paidAt;
    }) ?? claim.submissions[0]
  );
}

function claimLine(
  claim: ExpenseClaimRecord,
  submission: ExpenseClaimSubmission,
  patch: Partial<LineDraft> = {}
): LineDraft {
  const { facts } = submission;
  const approval = approvalOf(claim, submission);
  return {
    type: "CLAIM",
    claimId: claim.id,
    submissionNumber: submission.number,
    employeeName: claim.employeeName,
    amountCents: facts.amountCents,
    currency: facts.currency,
    merchant: facts.merchant,
    expenseDate: facts.expenseDate,
    category: facts.category,
    purpose: facts.purpose,
    allocationLabels: submission.allocationLabels,
    receipts: submission.receipts,
    missingReceiptReason: facts.missingReceiptReason,
    approvedAt: approval?.at ?? null,
    approvedByName: approval?.actorName ?? null,
    reimbursementId: null,
    paidOn: null,
    reference: null,
    reversesLineId: null,
    reversesBatchNumber: null,
    ...patch,
  };
}

const reversalOf = (line: ExportedClaimLine) => ({
  reversesLineId: line.lineId,
  reversesBatchNumber: line.batchNumber,
});

/**
 * Lines the next batch needs for this claim. Everything is compared with what was exported before,
 * so a line is never exported twice. A claim that is being corrected waits for its new decision.
 */
export function pendingExportLines(claim: ExpenseClaimRecord): LineDraft[] {
  const lines: LineDraft[] = [];
  const submissionOf = (number: number) =>
    claim.submissions.find((submission) => submission.number === number);
  const exported = claim.exportedLines.find(
    (line) => line.type === "CLAIM" && !isReversed(claim, line)
  );
  const decided = !["DRAFT", "SUBMITTED", "RETURNED"].includes(claim.status);
  if (decided) {
    const approved = claim.status === "APPROVED" ? lastSubmission(claim) : null;
    if (exported?.submissionNumber !== approved?.number) {
      const previous = exported && submissionOf(exported.submissionNumber);
      if (previous) {
        lines.push(
          claimLine(claim, previous, {
            type: "CLAIM_REVERSAL",
            amountCents: -previous.facts.amountCents,
            ...reversalOf(exported),
          })
        );
      }
      if (approved) {
        lines.push(claimLine(claim, approved));
      }
    }
  }
  for (const paid of claim.reimbursements) {
    const before = claim.exportedLines.find(
      (line) => line.type === "REIMBURSEMENT" && line.reimbursementId === paid.id
    );
    if (!before && !paid.voided) {
      lines.push(reimbursementLine(claim, paid, paymentSubmission(claim, paid), {}));
    } else if (before && paid.voided && !isReversed(claim, before)) {
      // Repeats the line it takes back, even if a correction was approved in between.
      const original = submissionOf(before.submissionNumber) ?? paymentSubmission(claim, paid);
      lines.push(
        reimbursementLine(claim, paid, original, {
          type: "REIMBURSEMENT_REVERSAL",
          amountCents: -paid.amountCents,
          ...reversalOf(before),
        })
      );
    }
  }
  return lines;
}

function reimbursementLine(
  claim: ExpenseClaimRecord,
  paid: ExpenseClaimReimbursement,
  submission: ExpenseClaimSubmission,
  patch: Partial<LineDraft>
): LineDraft {
  return claimLine(claim, submission, {
    type: "REIMBURSEMENT",
    amountCents: paid.amountCents,
    currency: paid.currency,
    receipts: [],
    reimbursementId: paid.id,
    paidOn: paid.paidOn,
    reference: paid.reference,
    ...patch,
  });
}

export const hasPendingExport = (claim: ExpenseClaimRecord) => pendingExportLines(claim).length > 0;

/** Build the immutable batch and the claims that remember what it contains. */
export function buildClaimExport(
  claims: ExpenseClaimRecord[],
  batch: { id: string; number: number; createdAt: string; createdByName: string | null }
): { batch: ExpenseClaimExport; claims: ExpenseClaimRecord[] } {
  const lines: ExpenseClaimExportLine[] = [];
  const exported = claims.map((claim) => {
    const added = pendingExportLines(claim).map((line, index) => ({
      ...line,
      id: randomUUID(),
      number: lines.length + index + 1,
    }));
    lines.push(...added);
    return {
      ...claim,
      exportedLines: [
        ...claim.exportedLines,
        ...added.map((line) => ({
          lineId: line.id,
          batchId: batch.id,
          batchNumber: batch.number,
          at: batch.createdAt,
          submissionNumber: line.submissionNumber,
          type: line.type,
          reimbursementId: line.reimbursementId,
          reversesLineId: line.reversesLineId,
        })),
      ],
    };
  });
  const totals = new Map<string, ExpenseClaimExport["totals"][number]>();
  for (const { currency, type, amountCents } of lines) {
    const total = totals.get(currency) ?? { currency, claimsCents: 0, reimbursementsCents: 0 };
    if (type === "CLAIM" || type === "CLAIM_REVERSAL") {
      total.claimsCents += amountCents;
    } else {
      total.reimbursementsCents += amountCents;
    }
    totals.set(currency, total);
  }
  return {
    batch: {
      ...batch,
      schemaVersion: 1,
      lineCount: lines.length,
      claimCount: new Set(lines.map(({ claimId }) => claimId)).size,
      totals: [...totals.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
      lines,
    },
    claims: exported,
  };
}
