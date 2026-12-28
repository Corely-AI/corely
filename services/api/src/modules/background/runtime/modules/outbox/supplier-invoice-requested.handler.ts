import { Inject, Injectable } from "@nestjs/common";
import { EMAIL_SENDER_PORT, type EmailSenderPort } from "@corely/kernel";
import { z } from "zod";
import {
  COMPOSED_SUPPLIER_INVOICE_REQUESTED,
  SUPPLIER_INVOICE_REQUESTED,
  SupplierInvoiceRequests,
} from "../../../../purchasing/public";
import type { EventHandler, OutboxEvent } from "./event-handler.interface";

const payloadSchema = z.object({ requestId: z.string().uuid(), deliveryId: z.string().uuid() });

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

  async handle(event: OutboxEvent): Promise<void> {
    if (!event.tenantId) {
      throw new Error("Missing tenant for supplier invoice request");
    }
    const { requestId, deliveryId } = payloadSchema.parse(event.payload);
    await this.requests.deliver(event.tenantId, { requestId, deliveryId }, this.email);
  }
}
