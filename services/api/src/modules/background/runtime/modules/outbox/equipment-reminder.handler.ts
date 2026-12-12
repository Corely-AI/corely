import { Injectable } from "@nestjs/common";
import { EquipmentReminderEvent } from "@corely/contracts";
import { EquipmentFollowUpUseCase } from "../../../../assets/public";
import type { EventHandler, OutboxEvent } from "./event-handler.interface";

/** Wakes a scheduled equipment reminder; the use case re-checks everything before acting. */
@Injectable()
export class EquipmentReminderHandler implements EventHandler {
  readonly eventType = EquipmentReminderEvent;

  constructor(private readonly followUps: EquipmentFollowUpUseCase) {}

  handle(event: OutboxEvent): Promise<void> {
    return this.followUps.deliver(event.tenantId, event.payload);
  }
}
