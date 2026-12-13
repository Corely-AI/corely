import type { RosterPeriod, RosterPublication, ShiftTemplate } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

/** Trusted tenant/workspace scope resolved from the authenticated request context. */
export interface ShiftsScope {
  tenantId: string;
  workspaceId: string;
}

/** What a replayed command returns: the referenced aggregate, read again without re-executing. */
export type ShiftsResultReference =
  | { kind: "period"; id: string }
  | { kind: "template"; id: string }
  | { kind: "settings"; id: string }
  | { kind: "preferences"; id: string };

export interface ShiftsReplay {
  fingerprint: string;
  reference: ShiftsResultReference;
}

/**
 * Persistence for roster periods, immutable publications, templates and command replays.
 * Every write must run inside `transaction`, which serializes all Shifts writers of a workspace.
 */
export interface ShiftsRepositoryPort {
  transaction<T>(scope: ShiftsScope, work: (tx: TransactionContext) => Promise<T>): Promise<T>;
  lock(scope: ShiftsScope, tx: TransactionContext): Promise<void>;

  listPeriods(scope: ShiftsScope, tx?: TransactionContext): Promise<RosterPeriod[]>;
  getPeriod(scope: ShiftsScope, id: string, tx?: TransactionContext): Promise<RosterPeriod | null>;
  savePeriod(scope: ShiftsScope, period: RosterPeriod, tx: TransactionContext): Promise<void>;

  /** Ascending by version. */
  listPublications(
    scope: ShiftsScope,
    periodId: string,
    tx?: TransactionContext
  ): Promise<RosterPublication[]>;
  getPublication(
    scope: ShiftsScope,
    periodId: string,
    version: number,
    tx?: TransactionContext
  ): Promise<RosterPublication | null>;
  /** Insert-only: an existing version is never overwritten. */
  insertPublication(
    scope: ShiftsScope,
    publication: RosterPublication,
    tx: TransactionContext
  ): Promise<void>;

  listTemplates(scope: ShiftsScope, tx?: TransactionContext): Promise<ShiftTemplate[]>;
  getTemplate(
    scope: ShiftsScope,
    id: string,
    tx?: TransactionContext
  ): Promise<ShiftTemplate | null>;
  saveTemplate(scope: ShiftsScope, template: ShiftTemplate, tx: TransactionContext): Promise<void>;

  getReplay(scope: ShiftsScope, key: string, tx: TransactionContext): Promise<ShiftsReplay | null>;
  saveReplay(
    scope: ShiftsScope,
    key: string,
    replay: ShiftsReplay,
    tx: TransactionContext
  ): Promise<void>;
}

export const SHIFTS_REPOSITORY = Symbol("SHIFTS_REPOSITORY");
