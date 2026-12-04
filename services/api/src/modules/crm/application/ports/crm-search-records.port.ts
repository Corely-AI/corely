export const CRM_SEARCH_RECORDS = Symbol("CRM_SEARCH_RECORDS");
export type CrmOwnedSearchKind = "LEADS" | "DEALS" | "NOTES";
export interface CrmSearchRecordsPort {
  candidates(
    tenantId: string,
    kind: CrmOwnedSearchKind,
    query: string,
    limit: number,
    access: { deals: boolean; parties: boolean }
  ): Promise<string[]>;
}
