import { BadRequestException, ForbiddenException, Injectable } from "@nestjs/common";
import {
  CurrencyCodeSchema,
  ExpenseClaimCurrencySchema,
  currencyMinorUnitDigits,
} from "@corely/contracts";
import { z } from "zod";
import type { TransactionContext } from "@corely/kernel";
import {
  paymentSourceRevision,
  type PaymentBatchActor,
  type PaymentReconciliationOwner,
  type PaymentSourceLine,
  type PaymentSourceReader,
} from "../../../../shared/payment-batches/payment-source";
import { EXPENSE_CLAIM_PERMISSIONS } from "../../expenses.permissions";
import { reimbursementBalance, wasApproved } from "../../domain/claims/claim-bookkeeping";
import type { ExpenseClaimRecord } from "../../domain/claims/expense-claim";
import { ExpenseClaimRepository } from "./claim-repository.port";
import { ClaimAccessService } from "./claim-access.service";

const PAGE_SIZE = 25;

@Injectable()
export class ClaimPaymentSource implements PaymentSourceReader {
  constructor(
    private readonly claims: ExpenseClaimRepository,
    private readonly access: ClaimAccessService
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

  async reconciliation(
    actor: PaymentBatchActor,
    id: string,
    tx?: TransactionContext
  ): Promise<PaymentReconciliationOwner | null> {
    const claim = await this.claims.get(actor, id, tx);
    if (!claim || claim.claimantUserId === actor.userId || !wasApproved(claim)) {
      return null;
    }
    const { reimbursedCents, outstandingCents, currency } = reimbursementBalance(claim);
    if (!currency) {
      return null;
    }
    return {
      version: String(claim.version),
      payee: claim.employeeName.trim() || null,
      documentRef: id,
      currency,
      scale: currencyMinorUnitDigits(currency),
      outstandingMinor: Math.max(0, outstandingCents),
      settledMinor: reimbursedCents,
      reopened: claim.status === "RETURNED" || claim.status === "SUBMITTED",
      canConfirm: claim.status === "APPROVED",
      evidence: claim.reimbursements.map((payment) => ({
        id: payment.id,
        amountMinor: payment.amountCents,
        currency: payment.currency,
        paidOn: payment.paidOn,
        reversedAt: payment.voided?.at ?? null,
        reversalReason: payment.voided?.reason ?? null,
      })),
    };
  }

  async lock(actor: PaymentBatchActor, _ids: string[], tx: TransactionContext) {
    await this.claims.lock(actor, tx);
  }

  private project(claim: ExpenseClaimRecord): PaymentSourceLine {
    const { outstandingCents, currency: storedCurrency } = reimbursementBalance(claim);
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
