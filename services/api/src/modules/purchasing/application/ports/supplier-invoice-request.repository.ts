import type { TransactionContext } from "@corely/kernel";
import type { PurchaseOrderStatus } from "@corely/contracts";

export type SupplierInvoiceRequest = {
  id: string;
  tenantId: string;
  workspaceId: string;
  purchaseOrderId: string;
  supplierPartyId: string;
  requestedBy: string;
  recipient: string;
  emailSubject?: string | null;
  emailMessage?: string | null;
  submissionFingerprint?: string | null;
  deliveryId: string;
  expiresAt: Date;
  deliveredAt: Date | null;
  deliveryErrorAt: Date | null;
  vendorBillId: string | null;
};

export type SupplierInvoiceOrder = {
  id: string;
  workspaceId?: string | null;
  schedulePriceToleranceMinor?: number | null;
  poNumber: string | null;
  status: PurchaseOrderStatus;
  supplierPartyId: string;
  currency: string;
  lineItems: {
    description: string;
    quantity: number;
    unitCostCents: number;
    unitPriceUnset?: boolean;
  }[];
};

export abstract class SupplierInvoiceRequestRepository {
  abstract findOrder(
    tenantId: string,
    orderId: string,
    tx?: TransactionContext
  ): Promise<SupplierInvoiceOrder | null>;

  abstract lockOrder(tenantId: string, orderId: string, tx: TransactionContext): Promise<void>;

  abstract findByOrder(
    tenantId: string,
    orderId: string,
    tx?: TransactionContext
  ): Promise<SupplierInvoiceRequest | null>;

  abstract findById(id: string, tx?: TransactionContext): Promise<SupplierInvoiceRequest | null>;

  abstract save(request: SupplierInvoiceRequest, tx: TransactionContext): Promise<void>;

  abstract markSubmitted(
    request: SupplierInvoiceRequest,
    vendorBillId: string,
    completedWithOriginal: boolean,
    submissionFingerprint: string,
    tx: TransactionContext
  ): Promise<void>;

  abstract recordDelivery(
    request: SupplierInvoiceRequest,
    outcome: "sent" | "retry",
    at: Date,
    tx?: TransactionContext
  ): Promise<void>;
}
