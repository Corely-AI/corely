import type { VendorBillReview, VendorBillReviewCommand } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type {
  FinanceRoutingActor,
  FinanceRoutingFields,
  FinanceRoutingSourceOwner,
  FinanceRoutingTargetOwner,
} from "../../../shared/finance-inbox/finance-document-owner";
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
export const VENDOR_BILL_DOCUMENT_ROUTING = Symbol("purchasing.document-routing");
export interface VendorBillDocumentRoutingPort
  extends FinanceRoutingSourceOwner, FinanceRoutingTargetOwner {
  confirmExisting(
    actor: FinanceRoutingActor,
    id: string,
    fields: FinanceRoutingFields,
    tx: TransactionContext
  ): Promise<void>;
}

export const VENDOR_BILL_DOCUMENT_REVIEW = Symbol("purchasing.finance-document-review");
export interface VendorBillDocumentReviewPort {
  decide(
    actor: FinanceRoutingActor,
    id: string,
    input: VendorBillReviewCommand,
    key: string
  ): Promise<VendorBillReview>;
}
