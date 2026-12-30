import { Injectable } from "@nestjs/common";
import {
  CustomerSupportEmailReceivedEvent,
  SupportEmailIntakeRequestedEvent,
} from "@corely/contracts";
import { CustomerSupportUseCase, SupportEmailInbox } from "../../../../issues/public";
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

  constructor(private readonly support: CustomerSupportUseCase) {}

  async handle(event: OutboxEvent) {
    await this.support.deliverIncomingEmailNotice(event.tenantId, event.payload);
  }
}
