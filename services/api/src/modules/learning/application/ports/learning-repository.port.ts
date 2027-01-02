import type { TrainingAssignment, TrainingPath } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

/** Trusted tenant/workspace scope resolved from the authenticated request context. */
export interface LearningScope {
  tenantId: string;
  workspaceId: string;
}

/** What a replayed command returns: the referenced record, read again without re-executing. */
export type LearningResultReference =
  | { kind: "path"; id: string }
  | { kind: "assignment"; id: string }
  /** An assign command: every chosen person's assignment and how many were new. */
  | { kind: "assignments"; ids: string[]; created: number }
  /** A re-attestation request: how many records it reopened and how many it left. */
  | { kind: "reattestation"; requested: number; remaining: number };

export interface LearningReplay {
  fingerprint: string;
  reference: LearningResultReference;
}

/**
 * Persistence for training paths, assignments and command replays. Every write must run inside
 * `transaction`, which serializes all Learning writers of a workspace.
 */
export interface LearningRepositoryPort {
  transaction<T>(scope: LearningScope, work: (tx: TransactionContext) => Promise<T>): Promise<T>;

  listPaths(scope: LearningScope, tx?: TransactionContext): Promise<TrainingPath[]>;
  countPaths(scope: LearningScope, tx?: TransactionContext): Promise<number>;
  getPath(scope: LearningScope, id: string, tx?: TransactionContext): Promise<TrainingPath | null>;
  savePath(scope: LearningScope, path: TrainingPath, tx: TransactionContext): Promise<void>;

  listAssignments(scope: LearningScope, tx?: TransactionContext): Promise<TrainingAssignment[]>;
  countAssignments(scope: LearningScope, tx?: TransactionContext): Promise<number>;
  getAssignment(
    scope: LearningScope,
    id: string,
    tx?: TransactionContext
  ): Promise<TrainingAssignment | null>;
  /** The one assignment of this path to this staff member, withdrawn or not. */
  findAssignment(
    scope: LearningScope,
    pathId: string,
    staffId: string,
    tx?: TransactionContext
  ): Promise<TrainingAssignment | null>;
  /** Claims the path and staff pair for a new assignment and stores it. */
  createAssignment(
    scope: LearningScope,
    assignment: TrainingAssignment,
    tx: TransactionContext
  ): Promise<void>;
  saveAssignment(
    scope: LearningScope,
    assignment: TrainingAssignment,
    tx: TransactionContext
  ): Promise<void>;

  /** Stores many existing assignments at once. */
  updateAssignments(
    scope: LearningScope,
    assignments: readonly TrainingAssignment[],
    tx: TransactionContext
  ): Promise<void>;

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
