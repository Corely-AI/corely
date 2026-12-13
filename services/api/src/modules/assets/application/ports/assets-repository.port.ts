import type { CustodyAssignment, Equipment, EquipmentHistoryEntry } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

/** Trusted tenant/workspace scope resolved from the authenticated request context. */
export interface AssetsScope {
  tenantId: string;
  workspaceId: string;
}

/** What a replayed command returns: the referenced record, read again without re-executing. */
export type AssetsResultReference = { kind: "equipment"; id: string };

export interface AssetsReplay {
  fingerprint: string;
  reference: AssetsResultReference;
}

export type AssetsIdentifierKind = "assetTag" | "serialNumber";

/**
 * Persistence for equipment records, their identifier index, insert-only history and command
 * replays. Every write must run inside `transaction`, which serializes all Assets writers of a
 * workspace.
 */
export interface AssetsRepositoryPort {
  transaction<T>(scope: AssetsScope, work: (tx: TransactionContext) => Promise<T>): Promise<T>;

  listEquipment(scope: AssetsScope, tx?: TransactionContext): Promise<Equipment[]>;
  countEquipment(scope: AssetsScope, tx?: TransactionContext): Promise<number>;
  getEquipment(scope: AssetsScope, id: string, tx?: TransactionContext): Promise<Equipment | null>;
  saveEquipment(scope: AssetsScope, equipment: Equipment, tx: TransactionContext): Promise<void>;

  /** Equipment id holding a normalized identifier in this workspace, archived records included. */
  findIdentifierOwner(
    scope: AssetsScope,
    kind: AssetsIdentifierKind,
    normalized: string,
    tx?: TransactionContext
  ): Promise<string | null>;
  /** Insert-only claim: fails when another record already holds the identifier. */
  claimIdentifier(
    scope: AssetsScope,
    kind: AssetsIdentifierKind,
    normalized: string,
    equipmentId: string,
    tx: TransactionContext
  ): Promise<void>;
  releaseIdentifier(
    scope: AssetsScope,
    kind: AssetsIdentifierKind,
    normalized: string,
    tx: TransactionContext
  ): Promise<void>;

  /** Insert-only: an existing version entry is never overwritten. */
  appendHistory(
    scope: AssetsScope,
    entry: EquipmentHistoryEntry,
    tx: TransactionContext
  ): Promise<void>;
  /** Ascending by version. */
  listHistory(
    scope: AssetsScope,
    equipmentId: string,
    tx?: TransactionContext
  ): Promise<EquipmentHistoryEntry[]>;

  /** All custody periods of the workspace, or of one item. */
  listAssignments(
    scope: AssetsScope,
    equipmentId?: string,
    tx?: TransactionContext
  ): Promise<CustodyAssignment[]>;
  getAssignment(
    scope: AssetsScope,
    equipmentId: string,
    id: string,
    tx?: TransactionContext
  ): Promise<CustodyAssignment | null>;
  saveAssignment(
    scope: AssetsScope,
    assignment: CustodyAssignment,
    tx: TransactionContext
  ): Promise<void>;
  /** Whether an exclusive custody claim exists for the item. */
  isHeld(scope: AssetsScope, equipmentId: string, tx?: TransactionContext): Promise<boolean>;
  /** Insert-only claim: fails when the item already has a holder. */
  claimCustody(
    scope: AssetsScope,
    equipmentId: string,
    assignmentId: string,
    tx: TransactionContext
  ): Promise<void>;
  releaseCustody(scope: AssetsScope, equipmentId: string, tx: TransactionContext): Promise<void>;

  getReplay(scope: AssetsScope, key: string, tx: TransactionContext): Promise<AssetsReplay | null>;
  saveReplay(
    scope: AssetsScope,
    key: string,
    replay: AssetsReplay,
    tx: TransactionContext
  ): Promise<void>;
}

export const ASSETS_REPOSITORY = Symbol("ASSETS_REPOSITORY");
