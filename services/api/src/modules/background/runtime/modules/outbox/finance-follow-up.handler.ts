import { FINANCE_FOLLOW_UP_DUE } from "@corely/contracts";
import { Injectable } from "@nestjs/common";
import { FinanceFollowUps } from "../../../../finance-inbox/public/follow-ups";
import { PublishNotificationUseCase } from "../../../../notifications/public";
import type { EventHandler, OutboxEvent } from "./event-handler.interface";

@Injectable()
export class FinanceFollowUpHandler implements EventHandler {
  readonly eventType = FINANCE_FOLLOW_UP_DUE;

  constructor(
    private readonly followUps: FinanceFollowUps,
    private readonly notifications: PublishNotificationUseCase
  ) {}

  async handle(event: OutboxEvent): Promise<void> {
    if (!event.tenantId) {
      throw new Error("Missing tenant for finance follow-up");
    }
    await this.followUps.deliver(event.tenantId, event.payload, async (reminder, tx) => {
      await this.notifications.execute(
        {
          tenantId: reminder.tenantId,
          workspaceId: reminder.workspaceId,
          recipientUserIds: [reminder.userId],
          type: "finance.follow-up",
          severity: "info",
          title: reminder.title ?? "A finance item needs attention",
          resource: {
            module: "finance-inbox",
            entityType: "follow-ups",
            entityId: reminder.workspaceId,
            url: "/finance/follow-ups",
          },
          dedupeKey: reminder.key,
          createdAt: reminder.createdAt,
        },
        tx
      );
    });
  }
}
