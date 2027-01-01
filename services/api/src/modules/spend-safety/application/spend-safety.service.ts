import { createHash } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  SpendSafetyReviewSchema,
  type ClearSpendHold,
  type SpendSafetyReview,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  ConflictError,
  NotFoundError,
  type AuditPort,
  type TransactionContext,
} from "@corely/kernel";
import {
  duplicateSpendReason,
  type SpendFacts,
  type SpendScope,
  type SpendSourceReader,
  type SpendSourceRef,
} from "../../../shared/spend-safety/facts";

export const SPEND_READERS = Symbol("SPEND_READERS");

export abstract class SpendClearanceStore {
  abstract lock(scope: SpendScope, tx: TransactionContext): Promise<void>;
  abstract find(
    scope: SpendScope,
    source: SpendSourceRef,
    tx?: TransactionContext
  ): Promise<{
    revision: string;
    clearance: NonNullable<SpendSafetyReview["clearance"]>;
  } | null>;
  abstract save(
    scope: SpendScope,
    source: SpendSourceRef,
    revision: string,
    clearance: NonNullable<SpendSafetyReview["clearance"]>,
    tx: TransactionContext,
    beneficiaryEvidence?: string
  ): Promise<void>;
}

@Injectable()
export class SpendSafetyService {
  constructor(
    @Inject(SPEND_READERS)
    private readonly readers: Record<SpendSourceRef["kind"], SpendSourceReader>,
    private readonly decisions: SpendClearanceStore,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort
  ) {}

  async inspect(
    source: SpendSourceRef,
    { tenantId, workspaceId }: SpendScope,
    tx?: TransactionContext,
    supplied?: SpendFacts
  ): Promise<SpendSafetyReview> {
    const scope = { tenantId, workspaceId };
    const subject = supplied ?? (await this.readers[source.kind].find(scope, source.id, tx));
    if (!subject) {
      throw new NotFoundError("Spend record not found");
    }

    const groups = await Promise.all(
      Object.values(this.readers).map((reader) => reader.candidates(scope, subject, tx))
    );
    const matches = groups
      .flat()
      .flatMap((candidate) => {
        const reason = duplicateSpendReason(subject, candidate);
        return reason
          ? [{ source: candidate.source, reason, basis: candidate.basis, hashes: candidate.hashes }]
          : [];
      })
      .sort((left, right) =>
        (left.source.kind + left.source.id).localeCompare(right.source.kind + right.source.id)
      );
    const reasons = [
      ...new Set([...subject.reasons, ...matches.map(({ reason }) => reason)]),
    ].sort();
    const revision = createHash("sha256")
      .update(
        JSON.stringify([
          scope.tenantId,
          scope.workspaceId,
          source,
          subject.basis,
          subject.hashes,
          reasons,
          matches,
        ])
      )
      .digest("hex");
    const recorded = reasons.length ? await this.decisions.find(scope, source, tx) : null;
    const clearance = recorded?.revision === revision ? recorded.clearance : null;
    const canClear =
      reasons.length > 0 &&
      !reasons.some((reason) => ["SAME_DOCUMENT", "MISSING_EVIDENCE", "DISPUTED"].includes(reason));

    return SpendSafetyReviewSchema.parse({
      revision,
      status: !reasons.length ? "CLEAR" : clearance && canClear ? "CLEARED" : "HELD",
      reasons,
      canClear: canClear && !clearance,
      clearance,
    });
  }

  async assertClear(
    source: SpendSourceRef,
    scope: SpendScope,
    tx: TransactionContext,
    supplied?: SpendFacts
  ) {
    const status = await this.inspectLocked(source, scope, tx, supplied);
    if (status.status === "HELD") {
      throw new ConflictError("Resolve the spend hold before proceeding.");
    }
  }

  /** Recheck a hold atomically with a command in the owning module. */
  async inspectLocked(
    source: SpendSourceRef,
    scope: SpendScope,
    tx: TransactionContext,
    supplied?: SpendFacts
  ) {
    await this.decisions.lock(scope, tx);
    return this.inspect(source, scope, tx, supplied);
  }

  /** Call only from the owning, authorized review command. */
  async clear(
    source: SpendSourceRef,
    actor: SpendScope & { userId: string },
    input: ClearSpendHold,
    tx: TransactionContext
  ) {
    const scope = { tenantId: actor.tenantId, workspaceId: actor.workspaceId };
    await this.decisions.lock(scope, tx);
    const subject = await this.readers[source.kind].find(scope, source.id, tx);
    if (!subject) {
      throw new NotFoundError("Spend record not found");
    }
    const status = await this.inspect(source, scope, tx, subject);
    if (input.revision !== status.revision) {
      throw new ConflictError(
        "Spend evidence changed. Refresh the review before clearing the hold."
      );
    }
    if (status.clearance?.actorId === actor.userId && status.clearance.reason === input.reason) {
      return status;
    }
    if (!status.canClear) {
      throw new ConflictError("Correct or reject the source record to resolve this hold.");
    }
    const clearance = { actorId: actor.userId, reason: input.reason, at: new Date().toISOString() };
    await this.decisions.save(
      scope,
      source,
      input.revision,
      clearance,
      tx,
      status.reasons.includes("VERIFY_BENEFICIARY") ? subject.beneficiaryEvidence : undefined
    );
    await this.audit.log(
      {
        tenantId: scope.tenantId,
        userId: actor.userId,
        action: "spend.hold-cleared",
        entityType: source.kind,
        entityId: source.id,
        metadata: {
          workspaceId: scope.workspaceId,
          revision: input.revision,
          reasons: status.reasons,
          reason: input.reason,
        },
      },
      tx
    );
    return { ...status, status: "CLEARED" as const, canClear: false, clearance };
  }
}
