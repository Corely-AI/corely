import { FinanceRuleOwnerEventSchema, FinanceRuleOwnerEventType } from "@corely/contracts";
import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { ExecuteFinanceWorkspaceRule } from "../../../../finance-inbox/public";
import type { EventHandler, OutboxEvent } from "./event-handler.interface";

const batchDraftCreated = z.object({
  batchId: z.string().uuid(),
  workspaceId: z.string().min(1),
  version: z.number().int().positive(),
  sourceCount: z.number().int().nonnegative(),
});

export const acknowledgeFinanceDraftCreation: EventHandler = {
  eventType: "finance.payment-batch.created",
  async handle(event) {
    if (!event.tenantId || !batchDraftCreated.safeParse(event.payload).success) {
      throw Object.assign(new Error("Invalid payment draft creation fact"), { permanent: true });
    }
  },
};

@Injectable()
export class FinanceWorkspaceRuleHandler implements EventHandler {
  readonly eventType = FinanceRuleOwnerEventType;

  constructor(private readonly rules: ExecuteFinanceWorkspaceRule) {}

  async handle(event: OutboxEvent) {
    const payload = FinanceRuleOwnerEventSchema.safeParse(event.payload);
    if (!event.tenantId || !payload.success) {
      throw Object.assign(new Error("Invalid finance rule owner fact"), { permanent: true });
    }
    await this.rules.handle(event.tenantId, payload.data);
  }
}
