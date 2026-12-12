import { BadRequestException, ConflictException, Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { ExpenseClaim } from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  type AuditPort,
  type OutboxPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { StaffOperationsLookup } from "../../../people/public";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import type { ExpenseClaimRecord } from "../../domain/claims/expense-claim";
import { ClaimAccessService, type ClaimAuthorization } from "./claim-access.service";
import { toHttpError } from "./claim-errors";
import { ExpenseClaimRepository } from "./claim-repository.port";
import { projectClaim } from "./claim-views";

type ClaimAction =
  | "created"
  | "updated"
  | "receipt-added"
  | "receipt-removed"
  | "submitted"
  | "recalled"
  | "withdrawn"
  | "approved"
  | "returned"
  | "rejected"
  | "reopened"
  | "reimbursement-recorded"
  | "reimbursement-voided";

export type ClaimCommand = {
  action: ClaimAction;
  /** Permission the caller needs, checked again inside the transaction. */
  permission: string;
  id: string | null;
  input: object;
  key: string | undefined;
  ctx: UseCaseContext;
};

/** Draft edits stay private; every other change may interest other parts of Corely. */
const PRIVATE_ACTIONS: ReadonlySet<ClaimAction> = new Set([
  "created",
  "updated",
  "receipt-added",
  "receipt-removed",
]);

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Who sent which command, so a retry can be told apart from a reused key. */
export function commandIdentity(userId: string, key: string | undefined, input: unknown) {
  if (!key || !/^[\w-]{1,160}$/.test(key)) {
    throw new BadRequestException("A valid Idempotency-Key is required");
  }
  return { key: digest([userId, key]), fingerprint: digest(input) };
}

@Injectable()
export class ClaimCommandsService {
  constructor(
    private readonly repo: ExpenseClaimRepository,
    private readonly access: ClaimAccessService,
    @Inject(StaffOperationsLookup)
    private readonly staff: Pick<StaffOperationsLookup, "forAccount">,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}

  /** Authorize, then replay or apply. State, audit, event and replay commit together. */
  async run(
    command: ClaimCommand,
    work: (
      auth: ClaimAuthorization,
      now: string,
      tx: TransactionContext
    ) => Promise<ExpenseClaimRecord>
  ): Promise<ExpenseClaim> {
    const { action, permission, id, input, key, ctx } = command;
    const { scope, userId } = await this.access.require(ctx, permission);
    const identity = commandIdentity(userId, key, [action, id, input]);
    try {
      return await this.repo.transaction(scope, async (tx) => {
        const auth = await this.access.require(ctx, permission, tx);
        const replay = await this.repo.replay(scope, identity.key, tx);
        if (replay) {
          if (replay.fingerprint !== identity.fingerprint) {
            throw new ConflictException("The idempotency key is already used for another command");
          }
          return this.present(replay.record, auth, tx);
        }
        const record = await work(auth, this.clock.now().toISOString(), tx);
        await this.repo.save(scope, record, tx);
        await this.repo.saveReplay(
          scope,
          identity.key,
          { fingerprint: identity.fingerprint, record },
          tx
        );
        await this.recordChange(action, record, auth, ctx, tx);
        return this.present(record, auth, tx);
      });
    } catch (error) {
      throw toHttpError(error);
    }
  }

  /** The claim as this person may see it, with the person it waits for. */
  async present(claim: ExpenseClaimRecord, auth: ClaimAuthorization, tx?: TransactionContext) {
    if (claim.status !== "SUBMITTED") {
      return projectClaim(claim, auth, null);
    }
    const reviewerId = claim.approval?.reviewerUserId;
    const [profile, available] = reviewerId
      ? await Promise.all([
          this.staff.forAccount(auth.scope, reviewerId, tx),
          this.access.canReview(auth.scope, reviewerId, tx),
        ])
      : [null, false];
    return projectClaim(claim, auth, { name: profile?.displayName ?? null, available });
  }

  private async recordChange(
    action: ClaimAction,
    { id, version, status, approval }: ExpenseClaimRecord,
    auth: ClaimAuthorization,
    ctx: UseCaseContext,
    tx: TransactionContext
  ) {
    const { tenantId, workspaceId } = auth.scope;
    await this.audit.log(
      {
        tenantId,
        userId: auth.userId,
        action: `expenses.claim.${action}`,
        entityType: "ExpenseClaim",
        entityId: id,
        metadata: { workspaceId, version, status, policyId: approval?.policyId ?? null },
      },
      tx
    );
    if (!PRIVATE_ACTIONS.has(action)) {
      await this.outbox.enqueue(
        {
          tenantId,
          eventType: `expenses.claim.${action}`,
          payload: { claimId: id, workspaceId, version },
          correlationId: ctx.correlationId,
        },
        tx
      );
    }
  }
}
