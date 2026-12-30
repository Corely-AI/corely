import type {
  FinanceInboxCandidate,
  FinanceInboxSourcePage,
} from "../../../shared/finance-inbox/finance-inbox-source";

export const PURCHASING_FINANCE_INBOX_READER = Symbol("PURCHASING_FINANCE_INBOX_READER");

export interface PurchasingFinanceInboxReader {
  listFinanceInboxBills(
    tenantId: string,
    workspaceId: string,
    today: string,
    page: FinanceInboxSourcePage,
    canReadFiling: boolean
  ): Promise<FinanceInboxCandidate[]>;
}
