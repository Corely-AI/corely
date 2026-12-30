import { Injectable } from "@nestjs/common";
import {
  CUSTOMER_SUPPORT_REVIEW_CHANGED,
  CustomerSupportDigestEvent,
  CustomerSupportNoticeBackfillEvent,
  CustomerSupportNoticeRefreshEvent,
  CustomerSupportResponseDueEvent,
} from "@corely/contracts";
import { CustomerSupportNotifications, CustomerSupportUseCase } from "../../../../issues/public";
import type { EventHandler, OutboxEvent } from "../outbox/event-handler.interface";

@Injectable()
export class CustomerSupportResponseDueHandler implements EventHandler {
  readonly eventType = CustomerSupportResponseDueEvent;

  constructor(
    private readonly tickets: CustomerSupportUseCase,
    private readonly notices: CustomerSupportNotifications
  ) {}

  async handle(event: OutboxEvent): Promise<void> {
    await this.tickets.deliverResponseReminder(event.tenantId, event.payload);
    await this.notices.refreshTicket(event.tenantId, event.payload);
  }

  related(): EventHandler[] {
    return [
      {
        eventType: CustomerSupportDigestEvent,
        handle: ({ tenantId, payload }) => this.notices.digest(tenantId, payload),
      },
      {
        eventType: CUSTOMER_SUPPORT_REVIEW_CHANGED,
        recoverUnhandled: true,
        handle: ({ tenantId, payload }) => this.notices.changed(tenantId, payload),
      },
      {
        eventType: CustomerSupportNoticeRefreshEvent,
        handle: ({ tenantId, payload }) => this.notices.refreshTicket(tenantId, payload),
      },
      {
        eventType: CustomerSupportNoticeBackfillEvent,
        handle: ({ tenantId, payload }) => this.notices.backfill(tenantId, payload),
      },
    ];
  }
}
