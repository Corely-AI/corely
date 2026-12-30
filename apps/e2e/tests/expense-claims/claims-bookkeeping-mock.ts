import type {
  ExpenseClaim,
  ExpenseClaimExport,
  ExpenseClaimExportLine,
  ExpenseClaimExports,
  ExpenseClaimReimbursement,
  RecordExpenseClaimReimbursement,
} from "@corely/contracts";
import type { ClaimsApiState, StoredClaim } from "./claims-mock";

const uuid = (prefix: number, number: number) =>
  `${prefix}0000000-0000-4000-8000-${String(number).padStart(12, "0")}`;

export const wasApproved = (claim: StoredClaim) =>
  claim.history.some(({ action }) => action === "APPROVE");

export const payment = (
  claim: StoredClaim,
  { amountCents, paidOn, reference, method, note }: RecordExpenseClaimReimbursement,
  at: string,
  name: string
): ExpenseClaimReimbursement => ({
  id: uuid(3, claim.version),
  amountCents,
  currency: claim.submissions.at(-1)?.facts.currency ?? "EUR",
  paidOn,
  reference,
  method,
  note,
  recordedAt: at,
  recordedByName: name,
  voided: null,
});

type Line = Omit<ExpenseClaimExportLine, "id" | "number">;

/** Enough of the export rules to show every kind of line. The API tests cover the real rules. */
function pendingLines(claim: StoredClaim, batches: ExpenseClaimExport[]): Line[] {
  const submission = claim.submissions.at(-1);
  if (!submission || claim.status !== "APPROVED") {
    return [];
  }
  const exported = batches.flatMap(({ number, lines }) =>
    lines.filter(({ claimId }) => claimId === claim.id).map((line) => ({ ...line, batch: number }))
  );
  const { purpose, merchant, expenseDate, category, currency, amountCents, missingReceiptReason } =
    submission.facts;
  const base: Line = {
    type: "CLAIM",
    claimId: claim.id,
    submissionNumber: submission.number,
    employeeName: claim.employeeName,
    amountCents,
    currency,
    merchant,
    expenseDate,
    category,
    purpose,
    allocationLabels: submission.allocationLabels,
    receipts: submission.receipts,
    missingReceiptReason,
    approvedAt: claim.updatedAt,
    approvedByName: "Rita Reviewer",
    reimbursementId: null,
    paidOn: null,
    reference: null,
    reversesLineId: null,
    reversesBatchNumber: null,
  };
  const lines: Line[] = [];
  const previous = exported.filter(({ type }) => type === "CLAIM").at(-1);
  if (previous?.submissionNumber !== submission.number) {
    if (previous) {
      const { id, number, batch, ...line } = previous;
      lines.push({
        ...line,
        type: "CLAIM_REVERSAL",
        amountCents: -line.amountCents,
        reversesLineId: id,
        reversesBatchNumber: batch,
      });
    }
    lines.push(base);
  }
  for (const paid of claim.payments) {
    if (!paid.voided && !exported.some(({ reimbursementId }) => reimbursementId === paid.id)) {
      lines.push({
        ...base,
        type: "REIMBURSEMENT",
        amountCents: paid.amountCents,
        receipts: [],
        reimbursementId: paid.id,
        paidOn: paid.paidOn,
        reference: paid.reference,
      });
    }
  }
  return lines;
}

export function exportStateOf(claim: StoredClaim, batches: ExpenseClaimExport[]) {
  const exported = batches.some(({ lines }) => lines.some(({ claimId }) => claimId === claim.id));
  return exported ? (pendingLines(claim, batches).length ? "CHANGED" : "EXPORTED") : "NOT_EXPORTED";
}

export function bookkeepingView(
  claim: StoredClaim,
  batches: ExpenseClaimExport[],
  bookkept: boolean
): ExpenseClaim["bookkeeping"] {
  const facts = claim.submissions.at(-1)?.facts;
  const reimbursedCents = claim.payments
    .filter(({ voided }) => !voided)
    .reduce((sum, { amountCents }) => sum + amountCents, 0);
  const outstandingCents = (facts?.amountCents ?? 0) - reimbursedCents;
  return {
    reimbursementState:
      outstandingCents < 0
        ? "EXCEEDED"
        : !reimbursedCents
          ? "OPEN"
          : outstandingCents
            ? "PARTIAL"
            : "PAID",
    currency: facts?.currency ?? "EUR",
    reimbursedCents,
    outstandingCents,
    reimbursements: claim.payments,
    exportState: bookkept ? exportStateOf(claim, batches) : null,
    exports: bookkept
      ? batches
          .filter(({ lines }) => lines.some(({ claimId }) => claimId === claim.id))
          .map(({ id, number, createdAt }) => ({ batchId: id, number, at: createdAt }))
      : [],
  };
}

export function createExport(state: ClaimsApiState, name: string): ExpenseClaimExport {
  const number = state.batches.length + 1;
  const lines = state.claims
    .flatMap((claim) => pendingLines(claim, state.batches))
    .map((line, index) => ({ ...line, id: uuid(4, number * 100 + index), number: index + 1 }));
  const sum = (types: string[]) =>
    lines
      .filter(({ type }) => types.includes(type))
      .reduce((total, { amountCents }) => total + amountCents, 0);
  const batch: ExpenseClaimExport = {
    id: uuid(5, number),
    number,
    schemaVersion: 1,
    createdAt: state.now(),
    createdByName: name,
    lineCount: lines.length,
    claimCount: new Set(lines.map(({ claimId }) => claimId)).size,
    totals: [
      {
        currency: "EUR",
        claimsCents: sum(["CLAIM", "CLAIM_REVERSAL"]),
        reimbursementsCents: sum(["REIMBURSEMENT"]),
      },
    ],
    lines,
  };
  state.batches.unshift(batch);
  return batch;
}

export function exportsList(state: ClaimsApiState): ExpenseClaimExports {
  return {
    pendingClaims: state.claims.filter((claim) => pendingLines(claim, state.batches).length).length,
    batchSize: 200,
    items: state.batches.map(({ lines: _lines, ...summary }) => summary),
    total: state.batches.length,
    page: 1,
    pageSize: 25,
  };
}
