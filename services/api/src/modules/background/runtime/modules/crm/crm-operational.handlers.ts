import { z } from "zod";
import {
  CrmDealTransitionFactSchema,
  CommunicationStatusChangedFactSchema,
  CrmFollowUpRuleFactSchema,
  CrmFollowUpTriggeredFactSchema,
} from "@corely/contracts";
import type { CrmFollowUpTriggerService } from "../../../../crm";
import type { EventHandler, OutboxEvent } from "../outbox/event-handler.interface";
class InvalidCrmFact extends Error {
  readonly permanent = true;
}
const activityFact = z.object({ activityId: z.string().min(1) });
export function createCrmOperationalHandlers(
  triggers: Pick<CrmFollowUpTriggerService, "onWon">
): EventHandler[] {
  return [
    "crm.deal.stage.changed",
    "crm.deal.won",
    "crm.deal.lost",
    "crm.activity.created",
    "crm.activity.completed",
    "crm.communication.status.changed",
    "crm.follow-up.rule.changed",
    "crm.follow-up.trigger.applied",
  ].map((eventType) => ({
    eventType,
    async handle(event: OutboxEvent) {
      if (!event.tenantId || event.eventType !== eventType) {
        throw new InvalidCrmFact("Invalid CRM fact");
      }
      const schema = eventType.startsWith("crm.deal.")
        ? CrmDealTransitionFactSchema
        : eventType === "crm.follow-up.rule.changed"
          ? CrmFollowUpRuleFactSchema
          : eventType === "crm.follow-up.trigger.applied"
            ? CrmFollowUpTriggeredFactSchema
            : eventType === "crm.communication.status.changed"
              ? CommunicationStatusChangedFactSchema
              : activityFact;
      if (!schema.safeParse(event.payload).success) {
        throw new InvalidCrmFact("Invalid CRM fact payload");
      }
      if (eventType === "crm.deal.won") {
        await triggers.onWon(event.tenantId, event.payload);
      }
    },
  }));
}
