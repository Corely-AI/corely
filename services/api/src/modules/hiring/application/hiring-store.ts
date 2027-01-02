import type { HiringOpening, HiringCandidate } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
export type HiringScope = { tenantId: string; workspaceId: string };
export type RegisterData = { openings: HiringOpening[]; candidates: HiringCandidate[] };
export type Receipt = { fingerprint: string; id: string };

export abstract class HiringStore {
  abstract candidate(
    scope: HiringScope,
    id: string,
    tx: TransactionContext
  ): Promise<HiringCandidate | null>;
  abstract days(scope: HiringScope, tx: TransactionContext): Promise<number>;
  abstract configure(scope: HiringScope, days: number, tx: TransactionContext): Promise<number>;
  abstract erase(
    scope: HiringScope,
    id: string,
    documents: string[],
    tx: TransactionContext
  ): Promise<void>;
  abstract pending(
    scope: HiringScope,
    id: string,
    now: number,
    tx: TransactionContext
  ): Promise<string[]>;
  abstract stageFile(
    scope: HiringScope,
    candidateId: string,
    id: string,
    expiresAt: number,
    tx: TransactionContext
  ): Promise<void>;
  abstract staged(scope: HiringScope, id: string, tx: TransactionContext): Promise<boolean>;
  abstract clearStagedFile(scope: HiringScope, id: string, tx: TransactionContext): Promise<void>;
  abstract transaction<T>(
    scope: HiringScope,
    work: (tx: TransactionContext) => Promise<T>
  ): Promise<T>;
  abstract load(scope: HiringScope, tx: TransactionContext): Promise<RegisterData>;
  abstract save(
    scope: HiringScope,
    record: HiringOpening | HiringCandidate,
    tx: TransactionContext
  ): Promise<void>;
  abstract replay(scope: HiringScope, key: string, tx: TransactionContext): Promise<Receipt | null>;
  abstract remember(
    scope: HiringScope,
    key: string,
    receipt: Receipt,
    tx: TransactionContext
  ): Promise<void>;
}
