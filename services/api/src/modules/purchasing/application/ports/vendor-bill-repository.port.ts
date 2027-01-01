import type { TransactionContext } from "@corely/kernel";
import type {
  SubmittedSupplierInvoice,
  SupplierInvoiceScheduleExceptions,
} from "@corely/contracts";
import type { VendorBillAggregate } from "../../domain/vendor-bill.aggregate";
import type { VendorBillStatus } from "../../domain/purchasing.types";

export type ListVendorBillsFilters = {
  workspaceId?: string | null;
  ownedWorkspaceOnly?: boolean;
  status?: VendorBillStatus;
  supplierPartyId?: string;
  exactBillNumber?: string;
  sameTotal?: { currency: string; amountScale: 0 | null; totalCents: number };
  excludeId?: string;
  fromDate?: string;
  toDate?: string;
  dueFromDate?: string;
  dueToDate?: string;
  outstanding?: boolean;
  dueBeforeDate?: string;
  search?: string;
  cursor?: string;
  pageSize?: number;
};

export type ListVendorBillsResult = {
  items: VendorBillAggregate[];
  nextCursor?: string | null;
};

export interface VendorBillRepositoryPort {
  findSupplierInvoiceDetails?(
    tenantId: string,
    workspaceId: string,
    vendorBillId: string,
    tx?: TransactionContext
  ): Promise<SubmittedSupplierInvoice | undefined>;
  findSupplierInvoiceScheduleExceptions?(
    tenantId: string,
    workspaceId: string,
    billId: string,
    tx?: TransactionContext
  ): Promise<SupplierInvoiceScheduleExceptions | undefined>;
  findById(
    tenantId: string,
    vendorBillId: string,
    workspaceId?: string | null,
    tx?: TransactionContext
  ): Promise<VendorBillAggregate | null>;
  findByIdForUpdate(
    tenantId: string,
    vendorBillId: string,
    workspaceId: string | null | undefined,
    tx: TransactionContext
  ): Promise<VendorBillAggregate | null>;
  list(tenantId: string, filters: ListVendorBillsFilters): Promise<ListVendorBillsResult>;
  create(tenantId: string, vendorBill: VendorBillAggregate): Promise<void>;
  createOriginalDraft(vendorBill: VendorBillAggregate, tx: TransactionContext): Promise<boolean>;
  save(tenantId: string, vendorBill: VendorBillAggregate, tx?: TransactionContext): Promise<void>;
  savePaymentReversal(vendorBill: VendorBillAggregate, tx: TransactionContext): Promise<void>;
  findBySupplierBillNumber(
    tenantId: string,
    supplierPartyId: string,
    billNumber: string
  ): Promise<VendorBillAggregate | null>;
}

export const VENDOR_BILL_REPO = "purchasing/vendor-bill-repository";
