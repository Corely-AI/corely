import { Injectable } from "@nestjs/common";
import {
  CustomerSupportEmailReceivedEvent,
  SupportEmailIntakeRequestedEvent,
  SUPPORT_EMAIL_REPLY_REQUESTED,
} from "@corely/contracts";
import {
  CustomerSupportUseCase,
  CustomerSupportNotifications,
  SupportEmailInbox,
  SupportEmailReplies,
} from "../../../../issues/public";
import type { EventHandler, OutboxEvent } from "../outbox/event-handler.interface";

@Injectable()
export class SupportEmailIntakeHandler implements EventHandler {
  readonly eventType = SupportEmailIntakeRequestedEvent;

  constructor(private readonly inbox: SupportEmailInbox) {}

  async handle(event: OutboxEvent) {
    await this.inbox.process(event.tenantId, event.payload);
  }
}

@Injectable()
export class CustomerSupportEmailReceivedHandler implements EventHandler {
  readonly eventType = CustomerSupportEmailReceivedEvent;

  constructor(
    private readonly support: CustomerSupportUseCase,
    private readonly notices: CustomerSupportNotifications
  ) {}

  async handle(event: OutboxEvent) {
    await this.support.deliverIncomingEmailNotice(event.tenantId, event.payload);
    await this.notices.refreshTicket(event.tenantId, event.payload);
  }
}

@Injectable()
export class SupportEmailReplyHandler implements EventHandler {
  readonly eventType = SUPPORT_EMAIL_REPLY_REQUESTED;

  constructor(private readonly replies: SupportEmailReplies) {}

  async handle(event: OutboxEvent) {
    if (!event.tenantId) {
      throw new Error("Missing tenant for support reply");
    }
    await this.replies.dispatch(event.tenantId, event.payload);
  }
}
