import { CrmMailboxPolicyFactSchema } from "@corely/contracts";
import type { EventHandler, OutboxEvent } from "../outbox/event-handler.interface";
class InvalidPolicyFact extends Error {
  readonly permanent = true;
}
export class CrmMailboxPolicyRecordedHandler implements EventHandler {
  readonly eventType = "crm.mailbox.policy.changed";
  async handle(event: OutboxEvent) {
    if (
      !event.tenantId ||
      event.eventType !== this.eventType ||
      !CrmMailboxPolicyFactSchema.safeParse(event.payload).success
    ) {
      throw new InvalidPolicyFact("Invalid CRM mailbox policy fact");
    }
    // Changing an access policy does not itself send mail or run a sequence.
  }
}
