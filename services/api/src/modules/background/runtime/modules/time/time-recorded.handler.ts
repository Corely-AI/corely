import { TimeEventPayloadSchemas, TimeEventTypeSchema } from "@corely/contracts";
import type { EventHandler } from "../outbox/event-handler.interface";

/**
 * Nothing outside Time reacts to these facts yet, so nobody is notified. They are acknowledged
 * here because the outbox reports an event without a handler as a permanent failure. A later
 * consumer replaces the handler of its event.
 */
export const createTimeEventHandlers = (): EventHandler[] =>
  TimeEventTypeSchema.options.map((eventType) => ({
    eventType,
    async handle(event) {
      if (
        !event.tenantId ||
        event.eventType !== eventType ||
        !TimeEventPayloadSchemas[eventType].safeParse(event.payload).success
      ) {
        throw Object.assign(new Error("Invalid working-time fact"), { permanent: true });
      }
    },
  }));
