import type { IdentityMergeRecord, IdentityMergeField } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
export const IDENTITY_MERGE_REPO = Symbol("party.identity-merge-repository");
export interface IdentityMergeRepository {
  get(tenantId: string, id: string, tx?: TransactionContext): Promise<IdentityMergeRecord | null>;
  lockEvidence(tenantId: string, key: string, tx: TransactionContext): Promise<void>;
  candidates(
    tenantId: string,
    source: IdentityMergeRecord,
    tx?: TransactionContext
  ): Promise<IdentityMergeRecord[]>;
  apply(
    tenantId: string,
    source: IdentityMergeRecord,
    target: IdentityMergeRecord,
    choices: Partial<Record<IdentityMergeField, "source" | "target">>,
    userId: string,
    tx: TransactionContext
  ): Promise<void>;
}
