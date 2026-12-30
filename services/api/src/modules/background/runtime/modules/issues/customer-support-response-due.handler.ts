import { Injectable } from "@nestjs/common";
import { CustomerSupportResponseDueEvent } from "@corely/contracts";
import { CustomerSupportUseCase } from "../../../../issues/public";
import type { EventHandler, OutboxEvent } from "../outbox/event-handler.interface";

@Injectable()
export class CustomerSupportResponseDueHandler implements EventHandler {
  readonly eventType = CustomerSupportResponseDueEvent;

  constructor(private readonly tickets: CustomerSupportUseCase) {}

  async handle(event: OutboxEvent): Promise<void> {
    await this.tickets.deliverResponseReminder(event.tenantId, event.payload);
  }
}
