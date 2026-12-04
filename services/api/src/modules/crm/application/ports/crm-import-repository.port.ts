import type { CrmImportJob, CrmImportRow } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
export const CRM_IMPORT_REPOSITORY = Symbol("CRM_IMPORT_REPOSITORY");
export type CrmImportRecord = {
  job: CrmImportJob;
  userId: string;
  workspaceId: string;
  sourceDocumentId: string | null;
  errorDocumentId: string | null;
  sourceHash: string;
  cursor: number;
  resumePhase: "PREVIEW" | "APPLY" | null;
};
export type CrmImportRowRecord = {
  row: CrmImportRow;
  expectedUpdatedAt: string | null;
  planHash: string;
  customBeforeHash?: string;
  customMetadataHash?: string;
};
export interface CrmImportRepository {
  lock(tenantId: string, workspaceId: string, key: string, tx: TransactionContext): Promise<void>;
  get(
    tenantId: string,
    workspaceId: string,
    id: string,
    tx?: TransactionContext
  ): Promise<CrmImportRecord | null>;
  save(tenantId: string, record: CrmImportRecord, tx: TransactionContext): Promise<void>;
  recentIds(
    tenantId: string,
    workspaceId: string,
    userId: string,
    tx?: TransactionContext
  ): Promise<string[]>;
  saveRecentIds(
    tenantId: string,
    workspaceId: string,
    userId: string,
    ids: string[],
    tx: TransactionContext
  ): Promise<void>;
  rows(
    tenantId: string,
    workspaceId: string,
    id: string,
    version: number,
    offset: number,
    limit: number,
    tx?: TransactionContext
  ): Promise<CrmImportRowRecord[]>;
  saveRow(
    tenantId: string,
    workspaceId: string,
    id: string,
    version: number,
    record: CrmImportRowRecord,
    tx: TransactionContext
  ): Promise<void>;
  purgeRows(tenantId: string, workspaceId: string, id: string): Promise<void>;
}
