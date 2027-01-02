import { Injectable } from "@nestjs/common";
import { TrainingAssignmentDueEvent } from "@corely/contracts";
import { TrainingFollowUps } from "../../../../learning/public";
import type { EventHandler, OutboxEvent } from "./event-handler.interface";

/** Wakes the follow-up of a due training assignment; the use case re-checks everything. */
@Injectable()
export class TrainingAssignmentDueHandler implements EventHandler {
  readonly eventType = TrainingAssignmentDueEvent;

  constructor(private readonly followUps: TrainingFollowUps) {}

  handle(event: OutboxEvent): Promise<void> {
    return this.followUps.deliverDue(event.tenantId, event.payload);
  }
}
