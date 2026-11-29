import type {
  InvoiceTimeCommandResult,
  InvoiceTimeEntry,
  InvoiceTimeProject,
  InvoiceTimeTimer,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

export type InvoiceTimeScope = { tenantId: string; workspaceId: string; userId: string };
export type InvoiceTimeSession = { timer: InvoiceTimeTimer | null; lastProjectId: string | null };
export type InvoiceTimeReplay = { fingerprint: string; result: InvoiceTimeCommandResult };

export interface InvoiceTimeRepositoryPort {
  transaction<T>(scope: InvoiceTimeScope, work: (tx: TransactionContext) => Promise<T>): Promise<T>;
  projects(scope: InvoiceTimeScope, tx?: TransactionContext): Promise<InvoiceTimeProject[]>;
  saveProject(
    scope: InvoiceTimeScope,
    project: InvoiceTimeProject,
    tx: TransactionContext
  ): Promise<void>;
  entries(
    scope: InvoiceTimeScope,
    month: string,
    tx?: TransactionContext
  ): Promise<InvoiceTimeEntry[]>;
  saveEntry(
    scope: InvoiceTimeScope,
    entry: InvoiceTimeEntry,
    tx: TransactionContext
  ): Promise<void>;
  session(scope: InvoiceTimeScope, tx?: TransactionContext): Promise<InvoiceTimeSession>;
  saveSession(
    scope: InvoiceTimeScope,
    session: InvoiceTimeSession,
    tx: TransactionContext
  ): Promise<void>;
  replay(
    scope: InvoiceTimeScope,
    key: string,
    tx: TransactionContext
  ): Promise<InvoiceTimeReplay | null>;
  saveReplay(
    scope: InvoiceTimeScope,
    key: string,
    replay: InvoiceTimeReplay,
    tx: TransactionContext
  ): Promise<void>;
}
