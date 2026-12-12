import { CrmFieldsChangedFactSchema } from "@corely/contracts";
import type { EventHandler, OutboxEvent } from "../outbox/event-handler.interface";
class InvalidFieldsFact extends Error {
  readonly permanent = true;
}
export class CrmFieldsChangedRecordedHandler implements EventHandler {
  readonly eventType = "crm.fields.changed";
  async handle(event: OutboxEvent) {
    if (
      !event.tenantId ||
      event.eventType !== this.eventType ||
      !CrmFieldsChangedFactSchema.safeParse(event.payload).success
    ) {
      throw new InvalidFieldsFact("Invalid CRM fields lifecycle fact");
    }
    // A recorded field change does not implicitly execute a workflow or send a message.
  }
}
