import type { CrmExportJob, CrmExportQuery } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
export const CRM_EXPORT_REPOSITORY = Symbol("CRM_EXPORT_REPOSITORY");
export type CrmExportRecord = {
  job: CrmExportJob;
  userId: string;
  workspaceId: string;
  resolvedQuery: CrmExportQuery | null;
  documentId: string | null;
  dataFingerprint: string | null;
  artifactFingerprint: string | null;
};
export type CrmExportIndexes = { active: string[]; recent: string[] };
export interface CrmExportRepository {
  lock(tenantId: string, workspaceId: string, key: string, tx: TransactionContext): Promise<void>;
  get(
    tenantId: string,
    workspaceId: string,
    id: string,
    tx?: TransactionContext
  ): Promise<CrmExportRecord | null>;
  save(tenantId: string, record: CrmExportRecord, tx: TransactionContext): Promise<void>;
  indexes(
    tenantId: string,
    workspaceId: string,
    userId: string,
    tx?: TransactionContext
  ): Promise<CrmExportIndexes>;
  saveIndexes(
    tenantId: string,
    workspaceId: string,
    userId: string,
    indexes: CrmExportIndexes,
    tx: TransactionContext
  ): Promise<void>;
}
