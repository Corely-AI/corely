import { IdentityMergeResultSchema } from "@corely/contracts";
import type { EventHandler, OutboxEvent } from "../outbox/event-handler.interface";
class InvalidIdentityMergeEvent extends Error {
  readonly permanent = true;
}
class IdentityMergedHandler implements EventHandler {
  readonly eventType = "party.identity.merged";
  async handle(event: OutboxEvent): Promise<void> {
    const payload = IdentityMergeResultSchema.safeParse(event.payload);
    if (
      !event.tenantId ||
      event.eventType !== this.eventType ||
      !payload.success ||
      !payload.data.sourceId ||
      !payload.data.targetId ||
      payload.data.sourceId === payload.data.targetId
    ) {
      throw new InvalidIdentityMergeEvent("Invalid identity merge fact");
    }
    // Preserve this recorded fact in outbox history. Delivery side effects require an explicit consumer.
  }
}
export function createIdentityMergeHandlers(): EventHandler[] {
  return [new IdentityMergedHandler()];
}
