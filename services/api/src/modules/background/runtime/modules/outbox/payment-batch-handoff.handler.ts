import { Inject, Injectable } from "@nestjs/common";
import { EMAIL_SENDER_PORT, type EmailSenderPort } from "@corely/kernel";
import { z } from "zod";
import {
  PaymentBatchHandoffService,
  PAYMENT_BATCH_HANDOFF_QUEUED,
} from "../../../../payment-batches/public";
import type { EventHandler, OutboxEvent } from "./event-handler.interface";

const payloadSchema = z.object({
  workspaceId: z.string().min(1),
  batchId: z.string().uuid(),
  version: z.number().int().positive(),
  deliveryId: z.string().uuid(),
});

@Injectable()
export class PaymentBatchHandoffHandler implements EventHandler {
  readonly eventType = PAYMENT_BATCH_HANDOFF_QUEUED;
  constructor(
    private readonly handoff: PaymentBatchHandoffService,
    @Inject(EMAIL_SENDER_PORT) private readonly mail: EmailSenderPort
  ) {}

  async handle(event: OutboxEvent): Promise<void> {
    if (!event.tenantId) throw new Error("Missing tenant for payment batch handoff");
    const { workspaceId, batchId, version, deliveryId } = payloadSchema.parse(event.payload);
    await this.handoff.dispatch(
      { tenantId: event.tenantId, workspaceId },
      batchId,
      version,
      deliveryId,
      this.mail
    );
  }
}
