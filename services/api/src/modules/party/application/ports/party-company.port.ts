import type { TransactionContext } from "@corely/kernel";
export const PARTY_COMPANY_PORT = "party/company";
export interface PartyCompanyPort {
  lock(tenantId: string, partyIds: string[], tx: TransactionContext): Promise<void>;
  list(
    tenantId: string,
    personId: string,
    tx?: TransactionContext
  ): Promise<
    {
      id: string;
      displayName: string;
      archivedAt: string | null;
    }[]
  >;
  set(
    tenantId: string,
    personId: string,
    companyId: string | null,
    tx: TransactionContext
  ): Promise<void>;
}
