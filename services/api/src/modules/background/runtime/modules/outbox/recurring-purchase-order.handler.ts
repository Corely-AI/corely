import { Inject, Injectable } from "@nestjs/common";
import { EMAIL_SENDER_PORT, type EmailSenderPort } from "@corely/kernel";
import {
  GENERATE_RECURRING_PURCHASE_ORDER,
  REMIND_RECURRING_PURCHASE_ORDER,
  RecurringOrderEventSchema,
  RECURRING_ORDER_INVITATION_DELIVERED,
  RecurringOrderInvitationSchema,
  RecurringOrderReminderEventSchema,
  RecurringPurchaseOrders,
} from "../../../../purchasing/public";
import type { EventHandler, OutboxEvent } from "./event-handler.interface";

@Injectable()
export class RecurringPurchaseOrderHandler implements EventHandler {
  readonly eventType = GENERATE_RECURRING_PURCHASE_ORDER;

  constructor(
    private readonly recurring: RecurringPurchaseOrders,
    @Inject(EMAIL_SENDER_PORT) private readonly email: EmailSenderPort
  ) {}

  async handle({ tenantId, payload }: OutboxEvent) {
    if (!tenantId) {
      throw new Error("Missing tenant for recurring purchase order");
    }
    await this.recurring.generate(tenantId, RecurringOrderEventSchema.parse(payload));
  }

  invitationHandler(): EventHandler {
    return {
      eventType: RECURRING_ORDER_INVITATION_DELIVERED,
      handle: async ({ tenantId, payload }) => {
        if (!tenantId) {
          throw new Error("Missing tenant for recurring purchase order invitation");
        }
        await this.recurring.armReminders(tenantId, RecurringOrderInvitationSchema.parse(payload));
      },
    };
  }

  reminderHandler(): EventHandler {
    return {
      eventType: REMIND_RECURRING_PURCHASE_ORDER,
      handle: async ({ tenantId, payload }) => {
        if (!tenantId) {
          throw new Error("Missing tenant for recurring purchase order reminder");
        }
        await this.recurring.remind(
          tenantId,
          RecurringOrderReminderEventSchema.parse(payload),
          this.email
        );
      },
    };
  }
}
