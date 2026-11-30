import type { TransactionContext } from "./unit-of-work.port";

export const INVOICE_DELIVERY_CALLBACK_TAG = "corely_invoice_delivery_id";

export type InvoiceEmailDeliveryStatus =
  | "QUEUED"
  | "SENT"
  | "DELIVERED"
  | "BOUNCED"
  | "FAILED"
  | "DELAYED";

export interface InvoiceEmailDelivery {
  id: string;
  tenantId: string;
  invoiceId: string;
  to: string;
  status: InvoiceEmailDeliveryStatus;
  provider: string;
  providerMessageId?: string | null;
  idempotencyKey: string;
  reminderDate?: string | null;
  lastError?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface InvoiceEmailDeliveryRepoPort {
  findByIdempotencyKey(
    tenantId: string,
    idempotencyKey: string,
    tx?: TransactionContext
  ): Promise<InvoiceEmailDelivery | null>;

  findByReminderDate(
    tenantId: string,
    invoiceId: string,
    reminderDate: string,
    tx?: TransactionContext
  ): Promise<InvoiceEmailDelivery | null>;

  createIfAbsent(
    delivery: Omit<InvoiceEmailDelivery, "createdAt" | "updatedAt">,
    tx: TransactionContext
  ): Promise<boolean>;

  findById(tenantId: string, deliveryId: string): Promise<InvoiceEmailDelivery | null>;

  findByProviderMessageId(providerMessageId: string): Promise<InvoiceEmailDelivery | null>;

  hasUnlinkedResendDelivery(deliveryId: string, to: string): Promise<boolean>;

  create(
    delivery: Omit<InvoiceEmailDelivery, "createdAt" | "updatedAt">
  ): Promise<InvoiceEmailDelivery>;

  updateStatus(
    tenantId: string,
    deliveryId: string,
    status: InvoiceEmailDeliveryStatus,
    opts?: {
      providerMessageId?: string | null;
      lastError?: string | null;
    }
  ): Promise<void>;

  updateStatusByProviderMessageId(
    providerMessageId: string,
    status: InvoiceEmailDeliveryStatus,
    opts?: { lastError?: string | null; to?: string }
  ): Promise<void>;
}
