import type { TrainingPath } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

/** Trusted tenant/workspace scope resolved from the authenticated request context. */
export interface LearningScope {
  tenantId: string;
  workspaceId: string;
}

/** What a replayed command returns: the referenced record, read again without re-executing. */
export type LearningResultReference = { kind: "path"; id: string };

export interface LearningReplay {
  fingerprint: string;
  reference: LearningResultReference;
}

/**
 * Persistence for training paths and command replays. Every write must run inside
 * `transaction`, which serializes all Learning writers of a workspace.
 */
export interface LearningRepositoryPort {
  transaction<T>(scope: LearningScope, work: (tx: TransactionContext) => Promise<T>): Promise<T>;

  listPaths(scope: LearningScope, tx?: TransactionContext): Promise<TrainingPath[]>;
  countPaths(scope: LearningScope, tx?: TransactionContext): Promise<number>;
  getPath(scope: LearningScope, id: string, tx?: TransactionContext): Promise<TrainingPath | null>;
  savePath(scope: LearningScope, path: TrainingPath, tx: TransactionContext): Promise<void>;

  getReplay(
    scope: LearningScope,
    key: string,
    tx: TransactionContext
  ): Promise<LearningReplay | null>;
  saveReplay(
    scope: LearningScope,
    key: string,
    replay: LearningReplay,
    tx: TransactionContext
  ): Promise<void>;
}

export const LEARNING_REPOSITORY = Symbol("LEARNING_REPOSITORY");
