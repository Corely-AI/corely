import { FinanceRuleOwnerEventSchema, FinanceRuleOwnerEventType } from "@corely/contracts";
import { Injectable } from "@nestjs/common";
import { ExecuteFinanceWorkspaceRule } from "../../../../finance-inbox/public";
import type { EventHandler, OutboxEvent } from "./event-handler.interface";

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
