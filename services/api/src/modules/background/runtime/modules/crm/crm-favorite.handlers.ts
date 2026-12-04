import { CrmFavoriteFactSchema } from "@corely/contracts";
import type { EventHandler, OutboxEvent } from "../outbox/event-handler.interface";
class InvalidFavoriteFact extends Error {
  readonly permanent = true;
}
class RecordedFavoriteFact implements EventHandler {
  constructor(readonly eventType: string) {}
  async handle(event: OutboxEvent) {
    if (
      !event.tenantId ||
      event.eventType !== this.eventType ||
      !CrmFavoriteFactSchema.safeParse(event.payload).success
    ) {
      throw new InvalidFavoriteFact("Invalid CRM favorite lifecycle fact");
    }
    // Preference facts do not implicitly send messages or execute a workflow.
  }
}
export const createCrmFavoriteRecordedHandlers = (): EventHandler[] =>
  ["added", "removed", "reordered"].map(
    (action) => new RecordedFavoriteFact("crm.favorite." + action)
  );
