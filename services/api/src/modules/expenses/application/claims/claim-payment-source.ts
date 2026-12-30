import { BadRequestException, ForbiddenException, Inject, Injectable } from "@nestjs/common";
import {
  CurrencyCodeSchema,
  ExpenseClaimCurrencySchema,
  currencyMinorUnitDigits,
} from "@corely/contracts";
import { z } from "zod";
import type { TransactionContext } from "@corely/kernel";
import type { FinanceRuleOwnerFacts } from "../../../../shared/finance-inbox/finance-rule-owner";
import {
  paymentSourceRevision,
  type PaymentBatchActor,
  type PaymentReconciliationOwner,
  type PaymentSourceLine,
  type PaymentSourceReader,
} from "../../../../shared/payment-batches/payment-source";
import { EXPENSE_CLAIM_PERMISSIONS } from "../../expenses.permissions";
import {
  EXPENSE_RECEIPT_DOCUMENTS,
  type ExpenseReceiptDocumentsPort,
} from "../../../documents/public";
import { receiptOwner } from "./expense-claims.usecase";
import { reimbursementBalance, wasApproved } from "../../domain/claims/claim-bookkeeping";
import { lastSubmission, type ExpenseClaimRecord } from "../../domain/claims/expense-claim";
import { ExpenseClaimRepository } from "./claim-repository.port";
import { ClaimAccessService } from "./claim-access.service";
import { isBookkept, isReviewable } from "./claim-views";

const PAGE_SIZE = 25;

@Injectable()
export class ClaimPaymentSource implements PaymentSourceReader {
  constructor(
    private readonly claims: ExpenseClaimRepository,
    private readonly access: ClaimAccessService,
    @Inject(EXPENSE_RECEIPT_DOCUMENTS)
    private readonly documents: Pick<ExpenseReceiptDocumentsPort, "hasRegisteredOriginal">
  ) {}

  async canAccess(actor: PaymentBatchActor, tx?: TransactionContext) {
    try {
      await this.access.require(actor, EXPENSE_CLAIM_PERMISSIONS.bookkeeping, tx);
      return true;
    } catch (error) {
      if (error instanceof ForbiddenException) {
        return false;
      }
      throw error;
    }
  }

  async list(actor: PaymentBatchActor, cursor?: string) {
    if (cursor && !z.string().uuid().safeParse(cursor).success) {
      throw new BadRequestException("Invalid claim cursor");
    }
    const items = await this.claims.listPayableClaims(actor, actor.userId, PAGE_SIZE + 1, cursor);
    const page = items.slice(0, PAGE_SIZE);
    return {
      lines: page.map((item) => this.project(item)),
      nextCursor: items.length > PAGE_SIZE ? (page.at(-1)?.id ?? null) : null,
    };
  }

  async find(actor: PaymentBatchActor, id: string, tx?: TransactionContext) {
    const claim = await this.claims.get(actor, id, tx);
    return claim && claim.claimantUserId !== actor.userId && wasApproved(claim)
      ? this.project(claim)
      : null;
  }

  async financeRuleFacts(
    actor: PaymentBatchActor,
    id: string,
    tx: TransactionContext
  ): Promise<FinanceRuleOwnerFacts | null> {
    const claim = await this.claims.get(actor, id, tx);
    if (!claim || claim.claimantUserId === actor.userId) return null;
    const balance = reimbursementBalance(claim);
    return {
      sample: {
        documentKind: "CLAIM",
        payer: "PERSONAL_PAID",
        category: lastSubmission(claim)?.facts.category ?? undefined,
      },
      revision: String(claim.version),
      settled:
        claim.status === "APPROVED" &&
        balance.outstandingCents === 0 &&
        balance.reimbursedCents > 0,
      hasPendingReview: claim.status === "SUBMITTED",
    };
  }

  async canReadFinanceRuleOutcome(actor: PaymentBatchActor, id: string) {
    try {
      const auth = await this.access.authorize(actor);
      const claim = await this.claims.get(auth.scope, id);
      return Boolean(
        claim &&
        claim.claimantUserId !== actor.userId &&
        (isReviewable(claim, auth) || isBookkept(claim, auth))
      );
    } catch (error) {
      if (error instanceof ForbiddenException) return false;
      throw error;
    }
  }

  async hasOriginal(actor: PaymentBatchActor, id: string, tx: TransactionContext) {
    if (!(await this.canAccess(actor, tx))) return false;
    const claim = await this.claims.get(actor, id, tx);
    if (!claim || claim.status !== "APPROVED" || claim.claimantUserId === actor.userId) {
      return false;
    }
    for (const { id: receiptId } of lastSubmission(claim)?.receipts ?? []) {
      if (await this.documents.hasRegisteredOriginal(receiptOwner(actor, id, receiptId), tx)) {
        return true;
      }
    }
    return false;
  }

  async reconciliation(
    actor: PaymentBatchActor,
    id: string,
    tx?: TransactionContext
  ): Promise<PaymentReconciliationOwner | null> {
    const claim = await this.claims.get(actor, id, tx);
    if (!claim || claim.claimantUserId === actor.userId || !wasApproved(claim)) {
      return null;
    }
    const balance = reimbursementBalance(claim);
    const { payee, currency, scale } = this.project(claim, balance);
    if (!currency || scale === null) {
      return null;
    }
    return {
      version: String(claim.version),
      payee,
      documentRef: id,
      currency,
      scale,
      outstandingMinor: Math.max(0, balance.outstandingCents),
      settledMinor: balance.reimbursedCents,
      reopened: claim.status === "RETURNED" || claim.status === "SUBMITTED",
      closure: claim.status === "REJECTED" || claim.status === "WITHDRAWN" ? claim.status : null,
      canConfirm: Boolean(payee) && claim.status === "APPROVED",
      evidence: claim.reimbursements.map((payment) => ({
        id: payment.id,
        amountMinor: payment.amountCents,
        currency: payment.currency,
        paidOn: payment.paidOn,
        reversedAt: payment.voided?.at ?? null,
        reversalReason: payment.voided?.reason ?? null,
        method: payment.method ?? null,
        reference: payment.reference,
        note: payment.note,
        recordedAt: payment.recordedAt,
        recordedByUserId: payment.recordedByUserId ?? null,
        recordedByName: payment.recordedByName,
      })),
    };
  }

  async lock(actor: PaymentBatchActor, _ids: string[], tx: TransactionContext) {
    await this.claims.lock(actor, tx);
  }

  private project(
    claim: ExpenseClaimRecord,
    balance = reimbursementBalance(claim)
  ): PaymentSourceLine {
    const { outstandingCents, currency: storedCurrency } = balance;
    const candidateCurrency = CurrencyCodeSchema.safeParse(storedCurrency).data;
    const currency = candidateCurrency
      ? (ExpenseClaimCurrencySchema.safeParse(candidateCurrency).data ?? null)
      : null;
    const amountMinor = Math.max(outstandingCents, 0);
    const payee = claim.employeeName.trim() || null;
    return {
      source: { kind: "CLAIM", id: claim.id },
      ownerRevision: paymentSourceRevision([claim.version, amountMinor, storedCurrency]),
      payee,
      documentRef: claim.id,
      amountMinor,
      currency,
      scale: currency ? currencyMinorUnitDigits(currency) : null,
      dueDate: null,
      issue:
        claim.status !== "APPROVED"
          ? "NOT_APPROVED"
          : !amountMinor
            ? "NO_BALANCE"
            : !currency
              ? "INVALID_CURRENCY"
              : !payee
                ? "MISSING_PAYEE"
                : null,
    };
  }
}
