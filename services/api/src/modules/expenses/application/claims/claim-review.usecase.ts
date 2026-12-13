import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { DecideExpenseClaimSchema, type ExpenseClaim } from "@corely/contracts";
import type { UseCaseContext } from "@corely/kernel";
import { StaffOperationsLookup } from "../../../people/public";
import { assertVersion, decideClaim } from "../../domain/claims/expense-claim";
import { EXPENSE_CLAIM_PERMISSIONS } from "../../expenses.permissions";
import { ClaimCommandsService } from "./claim-commands.service";
import { ExpenseClaimRepository } from "./claim-repository.port";
import { isReviewable } from "./claim-views";

const ACTIONS = { APPROVE: "approved", RETURN: "returned", REJECT: "rejected" } as const;

/** Decisions of the assigned reviewer. */
@Injectable()
export class ClaimReviewUseCase {
  constructor(
    private readonly repo: ExpenseClaimRepository,
    private readonly commands: ClaimCommandsService,
    @Inject(StaffOperationsLookup)
    private readonly staff: Pick<StaffOperationsLookup, "forAccount">
  ) {}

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
        return decideClaim(claim, input, reviewer, now);
      }
    );
  }
}
