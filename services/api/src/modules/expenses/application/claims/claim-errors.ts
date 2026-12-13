import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import {
  ExpenseClaimExceptionsCode,
  ExpenseClaimFutureDateCode,
  ExpenseClaimOverLimitCode,
  ExpenseClaimReceiptRequiredCode,
} from "@corely/contracts";
import { ClaimRuleError } from "../../domain/claims/expense-claim";

export function requireClaimIdempotencyKey(key: string | undefined): string {
  if (!key || !/^[\w-]{1,160}$/.test(key)) {
    throw new BadRequestException("A valid Idempotency-Key is required");
  }
  return key;
}

/** Map deterministic claim rules to HTTP semantics. */
export function toHttpError(error: unknown): unknown {
  if (!(error instanceof ClaimRuleError)) {
    return error;
  }
  switch (error.code) {
    case "stale_version":
      return new ConflictException("The claim changed. Reload it before trying again.");
    case "not_editable":
      return new ConflictException("Only drafts and returned claims can be changed or submitted");
    case "not_recallable":
      return new ConflictException("Only a claim waiting for review can be taken back");
    case "not_withdrawable":
      return new ConflictException("This claim cannot be withdrawn");
    case "receipt_limit":
      return new BadRequestException("A claim can have up to five receipts");
    case "receipt_duplicate":
      return new ConflictException("This receipt is already attached to the claim");
    case "receipt_missing":
      return new NotFoundException("Receipt not found");
    case "receipt_required":
      return new BadRequestException({
        code: ExpenseClaimReceiptRequiredCode,
        message: "Attach the original receipt or explain why it is missing",
      });
    case "future_date":
      return new BadRequestException({
        code: ExpenseClaimFutureDateCode,
        message: "The expense date cannot be in the future",
      });
    case "over_limit":
      return new BadRequestException({
        code: ExpenseClaimOverLimitCode,
        message: "Explain why this claim is above the workspace limit",
      });
    case "not_decidable":
      return new ConflictException("This claim is not waiting for your review");
    case "self_approval":
      return new ForbiddenException("You cannot review your own claim");
    case "note_required":
      return new BadRequestException("Explain the decision");
    case "exceptions_not_accepted":
      return new BadRequestException({
        code: ExpenseClaimExceptionsCode,
        message: "Accept every policy exception before approving, or return the claim",
      });
    case "history_limit":
      return new ConflictException("The claim history limit was reached");
  }
}
