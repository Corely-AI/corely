import { Inject, Injectable, NotFoundException, Optional } from "@nestjs/common";
import {
  ClearSpendHoldSchema,
  DecideExpenseClaimSchema,
  type ExpenseClaim,
} from "@corely/contracts";
import { UseCaseError, type UseCaseContext } from "@corely/kernel";
import { toHttpException } from "../../../../shared/http/usecase-error.mapper";
import { SpendSafetyService } from "../../../spend-safety/public";
import { ClaimAccessService } from "./claim-access.service";
import { StaffOperationsLookup } from "../../../people/public";
import { assertVersion, decideClaim } from "../../domain/claims/expense-claim";
import { EXPENSE_CLAIM_PERMISSIONS } from "../../expenses.permissions";
import { ClaimCommandsService } from "./claim-commands.service";
import { ExpenseClaimRepository } from "./claim-repository.port";
import { isBookkept, isReviewable } from "./claim-views";

const ACTIONS = { APPROVE: "approved", RETURN: "returned", REJECT: "rejected" } as const;

/** Decisions of the assigned reviewer. */
@Injectable()
export class ClaimReviewUseCase {
  constructor(
    private readonly repo: ExpenseClaimRepository,
    private readonly commands: ClaimCommandsService,
    @Inject(StaffOperationsLookup)
    private readonly staff: Pick<StaffOperationsLookup, "forAccount">,
    @Optional() private readonly safetyService?: SpendSafetyService,
    @Optional() private readonly access?: ClaimAccessService
  ) {}

  async safety(id: string, ctx: UseCaseContext) {
    if (!this.access || !this.safetyService) {
      throw new NotFoundException("Expense claim not found");
    }
    const auth = await this.access.authorize(ctx);
    const claim = await this.repo.get(auth.scope, id);
    if (!claim || (!isReviewable(claim, auth) && !isBookkept(claim, auth))) {
      throw new NotFoundException("Expense claim not found");
    }
    const review = await this.safetyService.inspect({ kind: "CLAIM", id }, auth.scope);
    const reviewer = isReviewable(claim, auth);
    return {
      ...review,
      canClear:
        review.canClear &&
        (claim.status === "SUBMITTED" || claim.status === "APPROVED") &&
        reviewer,
      clearance: reviewer ? review.clearance : null,
    };
  }

  async clearSafety(id: string, raw: unknown, ctx: UseCaseContext) {
    const { access, safetyService } = this;
    if (!access || !safetyService) {
      throw new NotFoundException("Expense claim not found");
    }
    const input = ClearSpendHoldSchema.parse(raw);
    const { scope } = await access.require(ctx, EXPENSE_CLAIM_PERMISSIONS.review);
    return this.repo.transaction(scope, async (tx) => {
      const auth = await access.require(ctx, EXPENSE_CLAIM_PERMISSIONS.review, tx);
      const claim = await this.repo.get(auth.scope, id, tx);
      if (
        !claim ||
        !isReviewable(claim, auth) ||
        !["SUBMITTED", "APPROVED"].includes(claim.status)
      ) {
        throw new NotFoundException("Expense claim not found");
      }
      try {
        return await safetyService.clear(
          { kind: "CLAIM", id },
          { ...auth.scope, userId: auth.userId },
          input,
          tx
        );
      } catch (error) {
        throw error instanceof UseCaseError ? toHttpException(error) : error;
      }
    });
  }

  async decide(
    id: string,
    raw: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ): Promise<ExpenseClaim> {
    const { version, ...input } = DecideExpenseClaimSchema.parse(raw);
    return this.commands.run(
      {
        action: ACTIONS[input.decision],
        permission: EXPENSE_CLAIM_PERMISSIONS.review,
        id,
        input: { version, ...input },
        key,
        ctx,
      },
      async (auth, now, tx) => {
        const claim = await this.repo.get(auth.scope, id, tx);
        if (!claim || !isReviewable(claim, auth)) {
          throw new NotFoundException("Expense claim not found");
        }
        assertVersion(claim, version);
        const profile = await this.staff.forAccount(auth.scope, auth.userId, tx);
        const reviewer = { userId: auth.userId, name: profile?.displayName ?? null };
        const result = decideClaim(claim, input, reviewer, now);
        if (input.decision === "APPROVE") {
          try {
            await this.safetyService?.assertClear({ kind: "CLAIM", id }, auth.scope, tx);
          } catch (error) {
            throw error instanceof UseCaseError ? toHttpException(error) : error;
          }
        }
        return result;
      }
    );
  }
}
