import { Injectable } from "@nestjs/common";
import { SupportAttachmentCleanupEvent } from "@corely/contracts";
import { SupportAttachmentsUseCase } from "../../../../issues/public";
import type { EventHandler, OutboxEvent } from "../outbox/event-handler.interface";

@Injectable()
export class SupportAttachmentCleanupHandler implements EventHandler {
  readonly eventType = SupportAttachmentCleanupEvent;

  constructor(private readonly attachments: SupportAttachmentsUseCase) {}

  async handle(event: OutboxEvent): Promise<void> {
    await this.attachments.cleanup(event.tenantId, event.payload);
  }
}
