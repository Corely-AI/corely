import { Inject, Injectable } from "@nestjs/common";
import { EMAIL_SENDER_PORT, type EmailSenderPort } from "@corely/kernel";
import { z } from "zod";
import {
  COMPOSED_SUPPLIER_INVOICE_REQUESTED,
  SUPPLIER_INVOICE_REQUESTED,
  SUPPLIER_INVOICE_RECEIPT,
  SUPPLIER_INVOICE_UPLOAD_CLEANUP,
  SupplierInvoiceRequests,
} from "../../../../purchasing/public";
import type { EventHandler, OutboxEvent } from "./event-handler.interface";

const payloadSchema = z.object({ requestId: z.string().uuid(), deliveryId: z.string().uuid() });
const receiptPayloadSchema = z.object({
  requestId: z.string().uuid(),
  fromName: z.string().min(1).optional(),
  text: z.string().min(1),
  html: z.string().min(1),
});
const cleanupPayloadSchema = z.object({
  requestId: z.string().uuid(),
  workspaceId: z.string().min(1),
  attemptId: z.string().uuid(),
});
// Resend retains idempotency keys for 24 hours. Leave margin for delivery time.
const RECEIPT_RETRY_WINDOW_MS = 23 * 60 * 60 * 1000;

@Injectable()
export class SupplierInvoiceRequestedHandler implements EventHandler {
  readonly eventType = SUPPLIER_INVOICE_REQUESTED;

  constructor(
    private readonly requests: SupplierInvoiceRequests,
    @Inject(EMAIL_SENDER_PORT) private readonly email: EmailSenderPort
  ) {}

  composedHandler(): EventHandler {
    return {
      eventType: COMPOSED_SUPPLIER_INVOICE_REQUESTED,
      handle: (event) => this.handle(event),
    };
  }

  uploadCleanupHandler(): EventHandler {
    return {
      eventType: SUPPLIER_INVOICE_UPLOAD_CLEANUP,
      handle: async ({ tenantId, payload }) => {
        if (!tenantId) {
          throw new Error("Missing tenant for supplier invoice upload cleanup");
        }
        const { workspaceId, requestId, attemptId } = cleanupPayloadSchema.parse(payload);
        await this.requests.cleanupUpload(tenantId, { workspaceId, requestId, attemptId });
      },
    };
  }

  receiptHandler(): EventHandler {
    return {
      eventType: SUPPLIER_INVOICE_RECEIPT,
      recoverUnhandled: true,
      handle: async ({ tenantId, payload, createdAt }) => {
        if (!tenantId) {
          throw new Error("Missing tenant for supplier invoice receipt");
        }
        if (!createdAt || Date.now() - createdAt.getTime() >= RECEIPT_RETRY_WINDOW_MS) {
          throw Object.assign(new Error("Supplier invoice receipt delivery window expired"), {
            retryable: false,
          });
        }
        const { requestId, fromName, text, html } = receiptPayloadSchema.parse(payload);
        await this.requests.deliverReceipt(
          tenantId,
          { requestId, fromName, text, html },
          this.email
        );
      },
    };
  }

  async handle(event: OutboxEvent): Promise<void> {
    if (!event.tenantId) {
      throw new Error("Missing tenant for supplier invoice request");
    }
    const { requestId, deliveryId } = payloadSchema.parse(event.payload);
    await this.requests.deliver(event.tenantId, { requestId, deliveryId }, this.email);
  }
}
