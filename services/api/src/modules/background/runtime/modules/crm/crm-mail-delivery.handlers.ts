import { CrmMailDeliveryFactSchema } from "@corely/contracts";
import type { EventHandler, OutboxEvent } from "../outbox/event-handler.interface";
class InvalidDeliveryFact extends Error {
  readonly permanent = true;
}
export class CrmMailDeliveryRecordedHandler implements EventHandler {
  readonly eventType = "crm.mail.delivery.changed";
  async handle(event: OutboxEvent) {
    if (
      !event.tenantId ||
      event.eventType !== this.eventType ||
      !CrmMailDeliveryFactSchema.safeParse(event.payload).success
    ) {
      throw new InvalidDeliveryFact("Invalid CRM mail delivery fact");
    }
    // Delivery facts never cause another provider send.
  }
}
