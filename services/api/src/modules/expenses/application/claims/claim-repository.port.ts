import type {
  ExpenseClaimExport,
  ExpenseClaimExportSummary,
  ExpenseClaimLimit,
  ExpenseClaimStatus,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type { ExpenseClaimRecord } from "../../domain/claims/expense-claim";
import type { RawReceiptReading } from "../../domain/claims/receipt-reading";
import type { ReceiptReaderSource } from "./receipt-reader.port";
import type { FinanceInboxSourcePage } from "../../../../shared/finance-inbox/finance-inbox-source";

export type ClaimScope = { tenantId: string; workspaceId: string };
/** The claim as it was when the command completed, so a retry returns the same answer. */
export type ClaimReplay = { fingerprint: string; record: ExpenseClaimRecord };
export type ClaimListFilter = {
  audience: { kind: "claimant" | "reviewer" | "bookkeeper"; userId: string };
  /** Bookkeeping work that is still open. */
  open?: "reimbursement" | "export";
  status?: ExpenseClaimStatus;
  excludeClaimant?: string;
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
  requireMealParticipants?: boolean;
  /** The command that wrote this version, so a lost response can be retried. */
  lastCommand: { key: string; fingerprint: string };
};

export type SimilarClaims = {
  sha256: string[];
  facts: Array<{ amountCents: number; currency: string; expenseDate: string }>;
};

/** What the model returned for one receipt. Kept apart from the claim and checked on every use. */
export type StoredReading = {
  source: ReceiptReaderSource;
  raw: RawReceiptReading;
  readAt: string;
};

export abstract class ExpenseClaimRepository {
  /** Serializes every claim command of one workspace. */
  abstract transaction<T>(
    scope: ClaimScope,
    work: (tx: TransactionContext) => Promise<T>
  ): Promise<T>;
  abstract lockScope(scope: ClaimScope, tx: TransactionContext): Promise<void>;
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
  abstract listPayableClaims(
    scope: ClaimScope,
    bookkeeperId: string,
    take: number,
    afterId?: string
  ): Promise<ExpenseClaimRecord[]>;
  abstract listFinanceInboxClaims(
    scope: ClaimScope,
    audiences: ClaimListFilter["audience"][],
    page: FinanceInboxSourcePage
  ): Promise<Array<{ key: string; createdAt: Date; claim: ExpenseClaimRecord }>>;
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
  /** Claims with something to export, oldest approval work first, and how many there are. */
  abstract pendingExport(
    scope: ClaimScope,
    limit: number,
    tx?: TransactionContext
  ): Promise<{ items: ExpenseClaimRecord[]; total: number }>;
  abstract getExport(
    scope: ClaimScope,
    id: string,
    tx?: TransactionContext
  ): Promise<ExpenseClaimExport | null>;
  abstract addExport(
    scope: ClaimScope,
    batch: ExpenseClaimExport,
    tx: TransactionContext
  ): Promise<void>;
  /** Newest batches first, without their lines. */
  abstract listExports(
    scope: ClaimScope,
    page: number,
    pageSize: number,
    tx?: TransactionContext
  ): Promise<{ items: ExpenseClaimExportSummary[]; total: number }>;
  /** Newest other claims that share a receipt file or these facts, in any state. */
  abstract similar(
    scope: ClaimScope,
    exceptId: string,
    match: SimilarClaims,
    options?: { includeApprovedHistory?: boolean; afterId?: string; tx?: TransactionContext }
  ): Promise<ExpenseClaimRecord[]>;
  abstract reading(scope: ClaimScope, receiptId: string): Promise<StoredReading | null>;
  abstract saveReading(scope: ClaimScope, receiptId: string, reading: StoredReading): Promise<void>;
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
