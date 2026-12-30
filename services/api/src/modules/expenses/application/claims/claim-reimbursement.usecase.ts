import { Inject, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  ExpenseClaimReasonSchema,
  RecordExpenseClaimReimbursementSchema,
  type ExpenseClaim,
} from "@corely/contracts";
import { UseCaseError, type UseCaseContext } from "@corely/kernel";
import { toHttpException } from "../../../../shared/http/usecase-error.mapper";
import { StaffOperationsLookup } from "../../../people/public";
import { SpendSafetyService } from "../../../spend-safety/public";
import {
  recordReimbursement,
  reopenClaim,
  voidReimbursement,
} from "../../domain/claims/claim-bookkeeping";
import { assertVersion, type ExpenseClaimRecord } from "../../domain/claims/expense-claim";
import { EXPENSE_CLAIM_PERMISSIONS } from "../../expenses.permissions";
import { ClaimCommandsService, type ClaimCommand } from "./claim-commands.service";
import { ExpenseClaimRepository } from "./claim-repository.port";
import { isBookkept } from "./claim-views";

type Bookkeeper = { userId: string; name: string | null };

/** Evidence of payments made elsewhere, and corrections of approved claims. Moves no money. */
@Injectable()
export class ClaimReimbursementUseCase {
  constructor(
    private readonly repo: ExpenseClaimRepository,
    private readonly commands: ClaimCommandsService,
    @Inject(StaffOperationsLookup)
    private readonly staff: Pick<StaffOperationsLookup, "forAccount">,
    @Optional()
    @Inject(SpendSafetyService)
    private readonly safety?: Pick<SpendSafetyService, "assertClear">
  ) {}

  async record(id: string, raw: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { version, ...evidence } = RecordExpenseClaimReimbursementSchema.parse(raw);
    return this.change(
      { action: "reimbursement-recorded", id, input: { version, ...evidence }, key, ctx },
      version,
      (claim, bookkeeper, now) =>
        recordReimbursement(claim, { id: randomUUID(), ...evidence }, bookkeeper, now)
    );
  }

  async void(
    id: string,
    reimbursementId: string,
    raw: unknown,
    key: string | undefined,
    ctx: UseCaseContext
  ) {
    const { version, reason } = ExpenseClaimReasonSchema.parse(raw);
    const input = { version, reason, reimbursementId };
    return this.change(
      { action: "reimbursement-voided", id, input, key, ctx },
      version,
      (claim, bookkeeper, now) => voidReimbursement(claim, reimbursementId, reason, bookkeeper, now)
    );
  }

  async reopen(id: string, raw: unknown, key: string | undefined, ctx: UseCaseContext) {
    const { version, reason } = ExpenseClaimReasonSchema.parse(raw);
    return this.change(
      { action: "reopened", id, input: { version, reason }, key, ctx },
      version,
      (claim, bookkeeper, now) => reopenClaim(claim, reason, bookkeeper, now)
    );
  }

  private change(
    command: Omit<ClaimCommand, "permission" | "id"> & { id: string },
    version: number,
    apply: (claim: ExpenseClaimRecord, bookkeeper: Bookkeeper, now: string) => ExpenseClaimRecord
  ): Promise<ExpenseClaim> {
    const permission = EXPENSE_CLAIM_PERMISSIONS.bookkeeping;
    return this.commands.run({ ...command, permission }, async (auth, now, tx) => {
      const claim = await this.repo.get(auth.scope, command.id, tx);
      if (!claim || !isBookkept(claim, auth)) {
        throw new NotFoundException("Expense claim not found");
      }
      assertVersion(claim, version);
      if (command.action === "reimbursement-recorded") {
        try {
          await this.safety?.assertClear({ kind: "CLAIM", id: claim.id }, auth.scope, tx);
        } catch (error) {
          throw error instanceof UseCaseError ? toHttpException(error) : error;
        }
      }
      const profile = await this.staff.forAccount(auth.scope, auth.userId, tx);
      return apply(claim, { userId: auth.userId, name: profile?.displayName ?? null }, now);
    });
  }
}
