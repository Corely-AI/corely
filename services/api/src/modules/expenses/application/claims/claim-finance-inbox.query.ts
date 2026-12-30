import { ForbiddenException, Injectable } from "@nestjs/common";
import { currencyMinorUnitDigits, type FinanceInboxItem } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import {
  inboxPosition,
  registerDetails,
  type FinanceInboxCandidate,
  type FinanceInboxSourcePage,
} from "../../../../shared/finance-inbox/finance-inbox-source";
import { reimbursementBalance, wasApproved } from "../../domain/claims/claim-bookkeeping";
import { isEditable, lastSubmission } from "../../domain/claims/expense-claim";
import { hasPendingExport } from "../../domain/claims/claim-export";
import { EXPENSE_CLAIM_PERMISSIONS } from "../../expenses.permissions";
import type { ClaimFinanceInboxReader } from "../../public/finance-inbox-readers";
import { StaffOperationsLookup } from "../../../people/public";
import { ClaimAccessService } from "./claim-access.service";
import { ExpenseClaimRepository, type ClaimListFilter } from "./claim-repository.port";
import { isBookkept, isReviewable, isVisible, summarizeClaim } from "./claim-views";

const paymentStates = {
  OPEN: "OUTSTANDING",
  PARTIAL: "PARTIAL",
  PAID: "SETTLED",
  EXCEEDED: "EXCEPTION",
} as const;

@Injectable()
export class ClaimFinanceInboxQuery implements ClaimFinanceInboxReader {
  constructor(
    private readonly access: ClaimAccessService,
    private readonly claims: ExpenseClaimRepository,
    private readonly staff: StaffOperationsLookup
  ) {}

  async canReceiveFinanceFollowUp(
    ctx: UseCaseContext,
    id: string,
    purpose: "REVIEW" | "PAYMENT",
    tx?: TransactionContext
  ) {
    const auth = await this.access.authorize(ctx, tx);
    const claim = await this.claims.get(auth.scope, id, tx);
    if (!claim || claim.claimantUserId === auth.userId) {
      return false;
    }
    return purpose === "REVIEW"
      ? claim.status === "SUBMITTED" && isReviewable(claim, auth)
      : isBookkept(claim, auth);
  }

  async openFinanceInboxClaims(ctx: UseCaseContext) {
    const auth = await this.access.authorize(ctx).catch((error: unknown) => {
      if (error instanceof ForbiddenException) {
        return null;
      }
      throw error;
    });
    if (!auth) {
      return null;
    }
    const audiences: ClaimListFilter["audience"][] = [];
    if (auth.can(EXPENSE_CLAIM_PERMISSIONS.submit)) {
      audiences.push({ kind: "claimant", userId: auth.userId });
    }
    if (auth.can(EXPENSE_CLAIM_PERMISSIONS.review)) {
      audiences.push({ kind: "reviewer", userId: auth.userId });
    }
    if (auth.can(EXPENSE_CLAIM_PERMISSIONS.bookkeeping)) {
      audiences.push({ kind: "bookkeeper", userId: auth.userId });
    }
    if (!audiences.length) {
      return null;
    }
    const reviewerNames = new Map<string, Promise<string | null>>();
    const reviewerName = (userId: string) => {
      const cached = reviewerNames.get(userId);
      if (cached) {
        return cached;
      }
      const name = this.staff
        .forAccount(auth.scope, userId)
        .then((profile) => profile?.displayName ?? null);
      reviewerNames.set(userId, name);
      return name;
    };
    return async (page: FinanceInboxSourcePage) => {
      const rows = await this.claims.listFinanceInboxClaims(auth.scope, audiences, page);
      const project = async ({
        key,
        createdAt,
        claim,
      }: (typeof rows)[number]): Promise<FinanceInboxCandidate> => {
        const position = inboxPosition(key, createdAt);
        if (!isVisible(claim, auth)) {
          return { position, item: null };
        }
        const summary = summarizeClaim(claim, auth);
        const own = claim.claimantUserId === auth.userId;
        const paymentStatus = summary.reimbursementState
          ? paymentStates[summary.reimbursementState]
          : null;
        const steps = claimSteps(
          summary.status,
          own,
          paymentStatus,
          Boolean(summary.exportState && hasPendingExport(claim))
        );
        if (!steps && !page.register) {
          return { position, item: null };
        }
        const [nextAction, responsibleRole, reviewStatus] = steps ?? [
          "REVIEW",
          "FINANCE",
          claim.status === "APPROVED"
            ? "APPROVED"
            : claim.status === "DRAFT"
              ? "DRAFT"
              : "CORRECTION_REQUIRED",
        ];
        const outstandingMinor = summary.reimbursementState
          ? Math.max(0, reimbursementBalance(claim).outstandingCents)
          : null;
        const item: FinanceInboxItem = {
          source: "CLAIM",
          id: claim.id,
          revision: String(claim.version),
          canRouteDocument:
            own && auth.can(EXPENSE_CLAIM_PERMISSIONS.submit) && claim.routedDocument,
          label: null,
          counterparty: summary.merchant || null,
          date: summary.expenseDate ?? createdAt.toISOString().slice(0, 10),
          amountMinor: summary.amountCents,
          outstandingMinor,
          currency: summary.currency,
          amountScale: currencyMinorUnitDigits(summary.currency),
          nextAction,
          responsibleRole,
          overdue: null,
          reviewStatus,
          paymentStatus,
          filingStatus: summary.exportState,
        };
        if (!page.register) {
          return { position, item };
        }
        const submission = lastSubmission(claim);
        const working = own && (isEditable(claim.status) || claim.status === "WITHDRAWN");
        const facts = working ? claim.draft : submission?.facts;
        const latestPayment = summary.reimbursementState
          ? claim.reimbursements
              .filter(({ voided }) => !voided)
              .sort(
                (left, right) =>
                  right.paidOn.localeCompare(left.paidOn) ||
                  right.recordedAt.localeCompare(left.recordedAt)
              )[0]
          : undefined;
        const latestReview = [...claim.history]
          .reverse()
          .find(({ action }) => action === "APPROVE" || action === "RETURN" || action === "REJECT");
        const assignedReviewerId = claim.approval?.reviewerUserId;
        const reviewer =
          claim.status === "SUBMITTED"
            ? assignedReviewerId
              ? await reviewerName(assignedReviewerId)
              : null
            : (latestReview?.actorName ?? null);
        return {
          position,
          item: null,
          record: {
            ...item,
            nextAction: steps ? item.nextAction : null,
            paymentStatus: paymentStatus ?? (wasApproved(claim) ? null : "NOT_DUE"),
            register: registerDetails(createdAt, claim.status, {
              category: facts?.category ?? null,
              description: facts?.purpose || null,
              invoiceDate: summary.expenseDate ?? null,
              submittedBy: submission ? claim.employeeName : null,
              reviewSubmittedAt: submission?.submittedAt,
              assignedReviewer: reviewer,
              paymentDate: latestPayment?.paidOn ?? null,
              paymentReference: latestPayment?.reference ?? null,
              outstandingMinor,
              hasDocuments: Boolean((own ? claim.receipts : submission?.receipts)?.length),
              hasPaymentHistory: Boolean(summary.reimbursementState && claim.reimbursements.length),
            }),
          },
        };
      };
      return Promise.all(rows.map(project));
    };
  }
}

function claimSteps(
  status: ReturnType<typeof summarizeClaim>["status"],
  own: boolean,
  payment: FinanceInboxItem["paymentStatus"],
  pendingExport: boolean
):
  | [
      FinanceInboxItem["nextAction"],
      FinanceInboxItem["responsibleRole"],
      FinanceInboxItem["reviewStatus"],
    ]
  | null {
  if (status === "DRAFT" && own) {
    return ["COMPLETE_DRAFT", "SUBMITTER", "DRAFT"];
  }
  if (status === "RETURNED" && own) {
    return ["CORRECT", "SUBMITTER", "CORRECTION_REQUIRED"];
  }
  if (status === "SUBMITTED") {
    return ["REVIEW", "REVIEWER", "PENDING"];
  }
  if (payment === "EXCEPTION") {
    return ["RECONCILE", "FINANCE", status === "APPROVED" ? "APPROVED" : "CORRECTION_REQUIRED"];
  }
  if (status === "APPROVED" && (payment === "OUTSTANDING" || payment === "PARTIAL")) {
    return ["RECORD_PAYMENT", "FINANCE", "APPROVED"];
  }
  if (pendingExport) {
    return ["EXPORT", "FINANCE", status === "APPROVED" ? "APPROVED" : "CORRECTION_REQUIRED"];
  }
  return null;
}
