import type { CreateLeadInput } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
export const CRM_IMPORT_SALES_RECORDS = Symbol("CRM_IMPORT_SALES_RECORDS");
export type ImportSalesType = "LEADS" | "DEALS";
export type ImportSalesMatch = {
  id: string;
  displayName: string;
  updatedAt: string;
  status: string;
  stageId?: string;
  pipelineId?: string;
  partyId?: string;
};
export type ImportLeadPatch = Pick<
  CreateLeadInput,
  "firstName" | "lastName" | "companyName" | "email" | "phone" | "notes"
>;
export interface CrmImportSalesRecords {
  lock(tenantId: string, type: ImportSalesType, id: string, tx: TransactionContext): Promise<void>;
  match(
    tenantId: string,
    type: ImportSalesType,
    strategy: "ID" | "EMAIL" | "PHONE",
    value: string,
    tx?: TransactionContext
  ): Promise<ImportSalesMatch[]>;
  patchLead(
    tenantId: string,
    id: string,
    patch: ImportLeadPatch,
    now: Date,
    tx: TransactionContext
  ): Promise<void>;
}
