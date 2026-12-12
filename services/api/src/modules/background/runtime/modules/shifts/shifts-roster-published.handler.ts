import { Injectable } from "@nestjs/common";
import { SHIFTS_ROSTER_PUBLISHED_EVENT } from "@corely/contracts";
import { PublishNotificationUseCase } from "../../../../notifications/public";
import { ShiftsPublicationNotifier } from "../../../../shifts/public";
import type { EventHandler, OutboxEvent } from "../outbox/event-handler.interface";

/**
 * Notifies staff whose published shifts changed. Shifts decides recipients and version ordering
 * (stale and replayed events converge on the latest publication); Notifications stores one
 * in-app notification per (period, version, staff member) in the same transaction.
 */
@Injectable()
export class ShiftsRosterPublishedHandler implements EventHandler {
  readonly eventType = SHIFTS_ROSTER_PUBLISHED_EVENT;

  constructor(
    private readonly shifts: ShiftsPublicationNotifier,
    private readonly notifications: PublishNotificationUseCase
  ) {}

  async handle(event: OutboxEvent): Promise<void> {
    await this.shifts.deliver(event.tenantId, event.payload, (notification, tx) =>
      this.notifications.execute(notification, tx)
    );
  }
}
