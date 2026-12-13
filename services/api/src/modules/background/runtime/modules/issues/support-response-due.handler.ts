import { Injectable } from "@nestjs/common";
import { SupportResponseDueEvent } from "@corely/contracts";
import { SupportTicketsUseCase } from "../../../../issues/public";
import type { EventHandler, OutboxEvent } from "../outbox/event-handler.interface";

/**
 * Fires when a ticket's response target passes. Issues decides whether the reminder still
 * applies (unanswered, open, same clock, assigned); replays are absorbed by the dedupe key.
 */
@Injectable()
export class SupportResponseDueHandler implements EventHandler {
  readonly eventType = SupportResponseDueEvent;

  constructor(private readonly tickets: SupportTicketsUseCase) {}

  async handle(event: OutboxEvent): Promise<void> {
    await this.tickets.deliverResponseReminder(event.tenantId, event.payload);
  }
}
