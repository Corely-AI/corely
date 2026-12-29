import { BadRequestException, ForbiddenException, Injectable } from "@nestjs/common";
import { currencyMinorUnitDigits } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import {
  paymentSourceRevision,
  type PaymentBatchActor,
  type PaymentSourceLine,
  type PaymentSourceReader,
} from "../../../../shared/payment-batches/payment-source";
import { EXPENSE_CLAIM_PERMISSIONS } from "../../expenses.permissions";
import { reimbursementBalance, wasApproved } from "../../domain/claims/claim-bookkeeping";
import { lastSubmission, type ExpenseClaimRecord } from "../../domain/claims/expense-claim";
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
    const page = cursor ? Number(cursor) : 1;
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000) {
      throw new BadRequestException("Invalid claim page");
    }
    const { items, total } = await this.claims.list(actor, {
      audience: { kind: "bookkeeper", userId: actor.userId },
      excludeClaimant: actor.userId,
      status: "APPROVED",
      open: "reimbursement",
      page,
      pageSize: PAGE_SIZE,
    });
    return {
      lines: items.map((item) => this.project(item)),
      nextCursor: total > page * PAGE_SIZE ? String(page + 1) : null,
    };
  }

  async find(actor: PaymentBatchActor, id: string, tx?: TransactionContext) {
    const claim = await this.claims.get(actor, id, tx);
    return claim && claim.claimantUserId !== actor.userId && wasApproved(claim)
      ? this.project(claim)
      : null;
  }

  async hasOriginal(actor: PaymentBatchActor, id: string, tx: TransactionContext) {
    if (!(await this.canAccess(actor, tx))) return false;
    const claim = await this.claims.get(actor, id, tx);
    return Boolean(
      claim &&
      claim.status === "APPROVED" &&
      claim.claimantUserId !== actor.userId &&
      lastSubmission(claim)?.receipts.length
    );
  }

  async lock(actor: PaymentBatchActor, _ids: string[], tx: TransactionContext) {
    await this.claims.lockScope(actor, tx);
  }

  private project(claim: ExpenseClaimRecord): PaymentSourceLine {
    const { outstandingCents, currency } = reimbursementBalance(claim);
    const amountMinor = Math.max(outstandingCents, 0);
    const payee = claim.employeeName.trim() || null;
    return {
      source: { kind: "CLAIM", id: claim.id },
      ownerRevision: paymentSourceRevision([claim.version, amountMinor, currency]),
      payee,
      documentRef: claim.id,
      amountMinor,
      currency: currency || null,
      scale: currency ? currencyMinorUnitDigits(currency) : null,
      dueDate: null,
      issue:
        claim.status !== "APPROVED"
          ? "NOT_APPROVED"
          : !amountMinor || !currency
            ? "NO_BALANCE"
            : null,
    };
  }
}
