import type { ShiftRequestContext } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import type { RequestScope } from "./request-repository.port";

/**
 * What Requests needs from Shifts for `SHIFT_CLAIM` / `SHIFT_SWAP` (implemented by the Shifts
 * public `ShiftChangeRequestsService`). Requests never reads Shifts storage; Shifts owns every
 * roster rule and runs inside the Requests transaction it is given.
 */
export interface RequestShiftChangesPort {
  /** Rejects (HTTP 4xx) a proposal that no longer fits the referenced publication. */
  validateProposal(
    requesterStaffId: string,
    draft: unknown,
    ctx: UseCaseContext,
    tx?: TransactionContext
  ): Promise<void>;
  /** Affected shifts and participant names for the request detail. */
  describe(
    scope: RequestScope,
    requesterStaffId: string,
    draft: unknown,
    tx?: TransactionContext
  ): Promise<ShiftRequestContext>;
  /** Applies an approved request and publishes it once (idempotent per request version). */
  applyApproved(
    input: { requestId: string; requestVersion: number; requesterStaffId: string; draft: unknown },
    ctx: UseCaseContext,
    tx: TransactionContext
  ): Promise<{ periodId: string; publishedVersion: number }>;
}

export const REQUEST_SHIFT_CHANGES = Symbol("REQUEST_SHIFT_CHANGES");
