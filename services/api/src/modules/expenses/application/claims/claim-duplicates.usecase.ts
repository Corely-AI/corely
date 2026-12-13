import { Injectable, NotFoundException } from "@nestjs/common";
import type { ExpenseClaimDuplicates } from "@corely/contracts";
import type { UseCaseContext } from "@corely/kernel";
import {
  duplicateReasons,
  nearbyDates,
  type ComparableClaim,
} from "../../domain/claims/claim-duplicates";
import type { ExpenseClaimRecord } from "../../domain/claims/expense-claim";
import { ClaimAccessService, type ClaimAuthorization } from "./claim-access.service";
import { ExpenseClaimRepository } from "./claim-repository.port";
import { isVisible, projectClaim, summarizeClaim } from "./claim-views";

const MAX_ITEMS = 10;

/** Only what this person may see of the claim is compared. */
function comparable(claim: ExpenseClaimRecord, auth: ClaimAuthorization): ComparableClaim {
  const { merchant, expenseDate, amountCents, currency } = summarizeClaim(claim, auth);
  const sha256 = projectClaim(claim, auth, null).receipts.map((receipt) => receipt.sha256);
  return { merchant, expenseDate, amountCents, currency, sha256 };
}

/**
 * Points to other claims that could be about the same expense. It uses fixed rules, changes
 * nothing and makes no judgement: the same amount twice is often correct.
 */
@Injectable()
export class ClaimDuplicatesUseCase {
  constructor(
    private readonly repo: ExpenseClaimRepository,
    private readonly access: ClaimAccessService
  ) {}

  async find(id: string, ctx: UseCaseContext): Promise<ExpenseClaimDuplicates> {
    const auth = await this.access.authorize(ctx);
    const claim = await this.repo.get(auth.scope, id);
    if (!claim || !isVisible(claim, auth)) {
      throw new NotFoundException("Expense claim not found");
    }
    const subject = comparable(claim, auth);
    const { amountCents, currency, expenseDate, sha256 } = subject;
    const candidates = await this.repo.similar(auth.scope, id, {
      sha256,
      facts:
        amountCents !== null && expenseDate
          ? nearbyDates(expenseDate).map((date) => ({ amountCents, currency, expenseDate: date }))
          : [],
    });
    const items = candidates
      .filter((other) => other.status !== "WITHDRAWN" && isVisible(other, auth))
      .flatMap((other) => {
        const { id: claimId, status, employeeName, ...facts } = summarizeClaim(other, auth);
        const { merchant, expenseDate: date, amountCents: amount, currency: code } = facts;
        const reasons = duplicateReasons(subject, comparable(other, auth));
        return reasons.length
          ? [
              {
                claimId,
                status,
                employeeName,
                merchant,
                expenseDate: date,
                amountCents: amount,
                currency: code,
                reasons,
              },
            ]
          : [];
      });
    return { items: items.slice(0, MAX_ITEMS) };
  }
}
