import type { ExpenseClaimLimit, ExpenseClaimStatus } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type { ExpenseClaimRecord } from "../../domain/claims/expense-claim";

export type ClaimScope = { tenantId: string; workspaceId: string };
/** The claim as it was when the command completed, so a retry returns the same answer. */
export type ClaimReplay = { fingerprint: string; record: ExpenseClaimRecord };
export type ClaimListFilter = {
  audience: { kind: "claimant" | "reviewer"; userId: string };
  status?: ExpenseClaimStatus;
  page: number;
  pageSize: number;
};

/** Workspace review settings. Approval policies own the reviewer and the matching rules. */
export type ClaimReviewSettingsRecord = {
  version: number;
  defaultPolicyId: string;
  alternatePolicyId: string | null;
  thresholds: Array<{ currency: string; amountCents: number; policyId: string }>;
  limits: ExpenseClaimLimit[];
  /** The command that wrote this version, so a lost response can be retried. */
  lastCommand: { key: string; fingerprint: string };
};

export abstract class ExpenseClaimRepository {
  /** Serializes every claim command of one workspace. */
  abstract transaction<T>(
    scope: ClaimScope,
    work: (tx: TransactionContext) => Promise<T>
  ): Promise<T>;
  abstract get(
    scope: ClaimScope,
    id: string,
    tx?: TransactionContext
  ): Promise<ExpenseClaimRecord | null>;
  abstract save(
    scope: ClaimScope,
    record: ExpenseClaimRecord,
    tx: TransactionContext
  ): Promise<void>;
  abstract list(
    scope: ClaimScope,
    filter: ClaimListFilter
  ): Promise<{ items: ExpenseClaimRecord[]; total: number }>;
  abstract unassignedSubmissions(
    scope: ClaimScope,
    tx: TransactionContext
  ): Promise<ExpenseClaimRecord[]>;
  abstract replay(
    scope: ClaimScope,
    key: string,
    tx: TransactionContext
  ): Promise<ClaimReplay | null>;
  abstract saveReplay(
    scope: ClaimScope,
    key: string,
    replay: ClaimReplay,
    tx: TransactionContext
  ): Promise<void>;
  abstract settings(
    scope: ClaimScope,
    tx?: TransactionContext
  ): Promise<ClaimReviewSettingsRecord | null>;
  abstract saveSettings(
    scope: ClaimScope,
    settings: ClaimReviewSettingsRecord,
    tx: TransactionContext
  ): Promise<void>;
}
