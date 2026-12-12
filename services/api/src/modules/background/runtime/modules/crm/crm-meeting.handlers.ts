import { CrmMeetingFactSchema } from "@corely/contracts";
import type { EventHandler, OutboxEvent } from "../outbox/event-handler.interface";
class InvalidMeetingFact extends Error {
  readonly permanent = true;
}
export class CrmMeetingChangedHandler implements EventHandler {
  readonly eventType = "crm.meeting.changed";
  async handle(event: OutboxEvent) {
    if (
      !event.tenantId ||
      event.eventType !== this.eventType ||
      !CrmMeetingFactSchema.safeParse(event.payload).success
    ) {
      throw new InvalidMeetingFact("Invalid CRM meeting fact");
    }
    // Private calendar facts never trigger invitations or provider calls.
  }
}
