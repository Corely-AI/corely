import {
  ExpenseClaimEventPayloadSchema,
  ExpenseClaimEventTypeSchema,
  ExpenseClaimExportCreatedEventType,
  ExpenseClaimExportCreatedPayloadSchema,
} from "@corely/contracts";
import type { EventHandler } from "../outbox/event-handler.interface";

type FactSchema =
  | typeof ExpenseClaimEventPayloadSchema
  | typeof ExpenseClaimExportCreatedPayloadSchema;

const acknowledge = (eventType: string, schema: FactSchema): EventHandler => ({
  eventType,
  async handle(event) {
    if (
      !event.tenantId ||
      event.eventType !== eventType ||
      !schema.safeParse(event.payload).success
    ) {
      throw Object.assign(new Error("Invalid expense claim fact"), { permanent: true });
    }
  },
});

/**
 * Nothing outside Expenses reacts to claim facts yet, so nobody is notified. They are acknowledged
 * here because the outbox reports an event without a handler as a permanent failure. A later
 * consumer replaces the handler of its event.
 */
export const createExpenseClaimEventHandlers = (): EventHandler[] => [
  ...ExpenseClaimEventTypeSchema.options.map((eventType) =>
    acknowledge(eventType, ExpenseClaimEventPayloadSchema)
  ),
  acknowledge(ExpenseClaimExportCreatedEventType, ExpenseClaimExportCreatedPayloadSchema),
];
