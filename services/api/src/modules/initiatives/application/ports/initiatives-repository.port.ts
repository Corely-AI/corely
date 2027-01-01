import type { Initiative, InitiativeHistoryEntry, MilestoneTaskLink } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

/** Trusted tenant/workspace scope resolved from the authenticated request context. */
export interface InitiativesScope {
  tenantId: string;
  workspaceId: string;
}

/** A recorded command: a retry returns the named initiative without running again. */
export interface InitiativesReplay {
  fingerprint: string;
  initiativeId: string;
}

/**
 * Persistence for initiatives, their insert-only history and command replays. Every write runs
 * inside `transaction`, which serializes the Initiatives writers of a workspace.
 */
export interface InitiativesRepositoryPort {
  transaction<T>(scope: InitiativesScope, work: (tx: TransactionContext) => Promise<T>): Promise<T>;
  list(scope: InitiativesScope, tx?: TransactionContext): Promise<Initiative[]>;
  count(scope: InitiativesScope, tx?: TransactionContext): Promise<number>;
  get(scope: InitiativesScope, id: string, tx?: TransactionContext): Promise<Initiative | null>;
  save(scope: InitiativesScope, initiative: Initiative, tx: TransactionContext): Promise<void>;
  /** Insert-only: an existing version entry is never overwritten. */
  appendHistory(
    scope: InitiativesScope,
    entry: InitiativeHistoryEntry,
    tx: TransactionContext
  ): Promise<void>;
  /** Ascending by version. */
  listHistory(
    scope: InitiativesScope,
    initiativeId: string,
    tx?: TransactionContext
  ): Promise<InitiativeHistoryEntry[]>;
  /** Links of one initiative, oldest first. */
  listTaskLinks(
    scope: InitiativesScope,
    initiativeId: string,
    tx?: TransactionContext
  ): Promise<MilestoneTaskLink[]>;
  /** Insert-only: a task is linked to an initiative at most once. */
  addTaskLink(
    scope: InitiativesScope,
    link: MilestoneTaskLink,
    tx: TransactionContext
  ): Promise<void>;
  removeTaskLinks(
    scope: InitiativesScope,
    links: MilestoneTaskLink[],
    tx: TransactionContext
  ): Promise<void>;
  getReplay(
    scope: InitiativesScope,
    key: string,
    tx: TransactionContext
  ): Promise<InitiativesReplay | null>;
  saveReplay(
    scope: InitiativesScope,
    key: string,
    replay: InitiativesReplay,
    tx: TransactionContext
  ): Promise<void>;
}

export const INITIATIVES_REPOSITORY = Symbol("INITIATIVES_REPOSITORY");
