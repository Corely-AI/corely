import { Inject, Injectable } from "@nestjs/common";
import { EMAIL_SENDER_PORT, type EmailSenderPort } from "@corely/kernel";
import { z } from "zod";
import {
  COMPOSED_SUPPLIER_INVOICE_REQUESTED,
  SUPPLIER_INVOICE_REQUESTED,
  SUPPLIER_INVOICE_UPLOAD_CLEANUP,
  SupplierInvoiceRequests,
} from "../../../../purchasing/public";
import type { EventHandler, OutboxEvent } from "./event-handler.interface";

const payloadSchema = z.object({ requestId: z.string().uuid(), deliveryId: z.string().uuid() });
const cleanupPayloadSchema = z.object({
  requestId: z.string().uuid(),
  workspaceId: z.string().min(1),
  attemptId: z.string().uuid(),
});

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

  async handle(event: OutboxEvent): Promise<void> {
    if (!event.tenantId) {
      throw new Error("Missing tenant for supplier invoice request");
    }
    const { requestId, deliveryId } = payloadSchema.parse(event.payload);
    await this.requests.deliver(event.tenantId, { requestId, deliveryId }, this.email);
  }
}
