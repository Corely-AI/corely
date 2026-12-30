import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import type {
  FinanceInboxCandidate,
  FinanceInboxSourcePage,
} from "../../../shared/finance-inbox/finance-inbox-source";

export const EXPENSE_FINANCE_INBOX_READER = Symbol("EXPENSE_FINANCE_INBOX_READER");
export const RECEIPT_FINANCE_INBOX_READER = Symbol("RECEIPT_FINANCE_INBOX_READER");
export const CLAIM_FINANCE_INBOX_READER = Symbol("CLAIM_FINANCE_INBOX_READER");

export interface ExpenseFinanceInboxReader {
  listFinanceInboxExpenses(
    workspaceId: string,
    page: FinanceInboxSourcePage
  ): Promise<FinanceInboxCandidate[]>;
}

export interface ReceiptFinanceInboxReader {
  listFinanceInboxReceipts(
    actor: { tenantId: string; workspaceId: string; userId: string; canReview: boolean },
    page: FinanceInboxSourcePage
  ): Promise<FinanceInboxCandidate[]>;
}

export interface ClaimFinanceInboxReader {
  canReceiveFinanceFollowUp(
    ctx: UseCaseContext,
    id: string,
    purpose: "REVIEW" | "PAYMENT",
    tx?: TransactionContext
  ): Promise<boolean>;
  openFinanceInboxClaims(
    ctx: UseCaseContext
  ): Promise<((page: FinanceInboxSourcePage) => Promise<FinanceInboxCandidate[]>) | null>;
}
export const RECEIPT_DOCUMENT_ROUTING = Symbol("expenses.receipt-document-routing");
export const COMPANY_EXPENSE_DOCUMENT_ROUTING = Symbol("expenses.company-document-routing");
export const CLAIM_DOCUMENT_ROUTING = Symbol("expenses.claim-document-routing");
