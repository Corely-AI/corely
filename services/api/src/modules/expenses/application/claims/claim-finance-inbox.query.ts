import { reimbursementBalance } from "../../domain/claims/claim-bookkeeping";
import { ForbiddenException, Injectable } from "@nestjs/common";
import { currencyMinorUnitDigits, type FinanceInboxItem } from "@corely/contracts";
import type { UseCaseContext } from "@corely/kernel";
import {
  inboxPosition,
  type FinanceInboxSourcePage,
} from "../../../../shared/finance-inbox/finance-inbox-source";
import { hasPendingExport } from "../../domain/claims/claim-export";
import { EXPENSE_CLAIM_PERMISSIONS } from "../../expenses.permissions";
import type { ClaimFinanceInboxReader } from "../../public/finance-inbox-readers";
import { ClaimAccessService } from "./claim-access.service";
import { ExpenseClaimRepository, type ClaimListFilter } from "./claim-repository.port";
import { isVisible, summarizeClaim } from "./claim-views";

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
    private readonly claims: ExpenseClaimRepository
  ) {}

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
    return async (page: FinanceInboxSourcePage) => {
      const rows = await this.claims.listFinanceInboxClaims(auth.scope, audiences, page);
      return rows.map(({ key, createdAt, claim }) => {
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
        if (!steps) {
          return { position, item: null };
        }
        const [nextAction, responsibleRole, reviewStatus] = steps;
        const outstanding =
          claim.status === "APPROVED" && auth.can(EXPENSE_CLAIM_PERMISSIONS.bookkeeping)
            ? reimbursementBalance(claim).outstandingCents
            : null;
        const item: FinanceInboxItem = {
          source: "CLAIM",
          id: claim.id,
          revision: String(claim.version),
          label: null,
          counterparty: summary.merchant || null,
          date: summary.expenseDate ?? createdAt.toISOString().slice(0, 10),
          amountMinor: summary.amountCents,
          outstandingMinor: outstanding !== null && outstanding >= 0 ? outstanding : null,
          currency: summary.currency,
          amountScale: currencyMinorUnitDigits(summary.currency),
          nextAction,
          responsibleRole,
          overdue: null,
          reviewStatus,
          paymentStatus,
          filingStatus: summary.exportState,
        };
        return { position, item };
      });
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
