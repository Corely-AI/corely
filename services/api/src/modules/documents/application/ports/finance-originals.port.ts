import type { FinanceDocumentRoutingSource, FinanceDocumentTarget } from "@corely/contracts";
import type { ObjectStoragePort, TransactionContext } from "@corely/kernel";

export type FinanceOriginalScope = { tenantId: string; workspaceId: string };
export type FinanceOriginalSource = { kind: FinanceDocumentRoutingSource; id: string };
export type FinanceOriginal = {
  filename: string;
  mediaType: string;
  sizeBytes: number;
  sha256: string;
};

export interface FinanceOriginalsPort {
  describe(
    scope: FinanceOriginalScope,
    source: FinanceOriginalSource,
    tx?: TransactionContext
  ): Promise<FinanceOriginal | null>;
  downloadSource(
    scope: FinanceOriginalScope,
    source: FinanceOriginalSource
  ): Promise<Awaited<ReturnType<ObjectStoragePort["createSignedDownloadUrl"]>> | null>;
  downloadExpense(
    scope: FinanceOriginalScope,
    id: string
  ): Promise<Awaited<ReturnType<ObjectStoragePort["createSignedDownloadUrl"]>> | null>;
  sourceForTarget(
    scope: FinanceOriginalScope,
    target: FinanceDocumentTarget,
    tx?: TransactionContext
  ): Promise<FinanceOriginalSource | null>;
  link(
    scope: FinanceOriginalScope,
    source: FinanceOriginalSource,
    target: { kind: "VENDOR_BILL" | "RECEIPT" | "EXPENSE" | "CLAIM"; id: string },
    tx: TransactionContext
  ): Promise<void>;
}

export const FINANCE_ORIGINALS = Symbol("documents.finance-originals");
