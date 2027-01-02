import { Inject, Injectable } from "@nestjs/common";
import type { HiringCandidate } from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  type AuditPort,
  type OutboxPort,
  type TransactionContext,
} from "@corely/kernel";
import { CandidateDocuments } from "../../documents/public";
import { HiringStore, type HiringScope } from "./hiring-store";

@Injectable()
export class HiringRetention {
  constructor(
    private readonly store: HiringStore,
    private readonly files: CandidateDocuments,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort
  ) {}

  async close(scope: HiringScope, candidate: HiringCandidate, at: string, tx: TransactionContext) {
    const days = await this.store.days(scope, tx);
    const due = new Date(Date.parse(at) + days * 86400000);
    await this.enqueue(scope, candidate.id, due, tx);
    return { ...candidate, retentionAt: due.toISOString() };
  }

  // The outbox contains no filenames, names or contact data. The job always checks current state.
  async enqueue(scope: HiringScope, id: string, availableAt: Date, tx?: TransactionContext) {
    await this.outbox.enqueue(
      {
        tenantId: scope.tenantId,
        eventType: "hiring.retention.due",
        payload: { workspaceId: scope.workspaceId, id },
        availableAt,
        dispatch: "outbox-only",
      },
      tx
    );
  }

  async erase(
    scope: HiringScope,
    candidate: HiringCandidate,
    userId: string,
    tx: TransactionContext
  ) {
    const { tenantId, workspaceId } = scope;
    const { id, version, documents } = candidate;
    // Remove PII, invalidate replay fingerprints and persist an opaque cleanup list atomically.
    await this.store.erase(
      scope,
      id,
      documents.map((d) => d.id),
      tx
    );
    await this.audit.log(
      {
        tenantId,
        userId,
        action: "hiring.erase",
        entityType: "HiringCandidate",
        entityId: id,
        metadata: { workspaceId, version },
      },
      tx
    );
    await this.outbox.enqueue(
      { tenantId, eventType: "hiring.erase", payload: { workspaceId, id, version } },
      tx
    );
    if (documents.length) {
      await this.enqueue(scope, id, new Date(), tx);
    }
  }

  async run(scope: HiringScope, id: string, now = new Date()) {
    // Erasure continues after app disablement. Retrying a stale job cannot erase a new candidate.
    const pending = await this.store.transaction(scope, async (tx) => {
      const candidate = await this.store.candidate(scope, id, tx);
      if (candidate?.retentionAt && Date.parse(candidate.retentionAt) <= now.getTime()) {
        await this.erase(scope, candidate, "system:hiring-retention", tx);
      }
      return this.store.pending(scope, id, now.getTime(), tx);
    });
    // Network I/O is outside the transaction. Missing bytes are an idempotent success.
    for (const key of pending) {
      await this.files.remove(scope, id, key);
      await this.store.transaction(scope, (tx) => this.store.clearStagedFile(scope, key, tx));
    }
  }
}
