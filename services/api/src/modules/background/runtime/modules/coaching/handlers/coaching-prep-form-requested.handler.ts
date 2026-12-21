import { z } from "zod";
import { CoachingBookingCheckoutStore } from "../../../../../coaching-engagements/public";
import { BookingMeetings } from "../../../../../booking/public";
import { Injectable } from "@nestjs/common";
import { EventHandler, OutboxEvent } from "../../outbox/event-handler.interface";
import { COACHING_EVENTS, type CoachingPrepFormRequestedEvent } from "@corely/contracts";
import { PrepFormDispatchService } from "../services/prep-form-dispatch.service";

@Injectable()
export class CoachingPrepFormRequestedHandler implements EventHandler {
  readonly eventType = COACHING_EVENTS.PREP_FORM_REQUESTED;

  constructor(private readonly prepDispatch: PrepFormDispatchService) {}

  async handle(event: OutboxEvent): Promise<void> {
    const payload = event.payload as CoachingPrepFormRequestedEvent;
    await this.prepDispatch.dispatchScheduled({
      tenantId: event.tenantId,
      workspaceId: payload.workspaceId,
      sessionId: payload.sessionId,
    });
  }
}

@Injectable()
export class PaidCoachingPreparationConfirmedHandler implements EventHandler {
  readonly eventType = "coaching.booking.confirmed.v1";

  constructor(private readonly prepDispatch: PrepFormDispatchService) {}

  async handle(event: OutboxEvent): Promise<void> {
    const payload = z
      .object({
        workspaceId: z.string().min(1),
        sessionId: z.string().min(1).nullable(),
        prepScheduled: z.boolean().optional(),
      })
      .parse(event.payload);
    if (payload.prepScheduled || !payload.sessionId) {
      return;
    }
    await this.prepDispatch.dispatchScheduled({
      tenantId: event.tenantId,
      workspaceId: payload.workspaceId,
      sessionId: payload.sessionId,
    });
  }
}

@Injectable()
export class PaidCoachingPreparationRescheduledHandler implements EventHandler {
  readonly eventType = "booking.rescheduled";

  constructor(
    private readonly checkouts: CoachingBookingCheckoutStore,
    private readonly prepDispatch: PrepFormDispatchService,
    private readonly meetings: BookingMeetings
  ) {}

  async handle(event: OutboxEvent): Promise<void> {
    const payload = z
      .object({
        workspaceId: z.string().min(1).nullable(),
        bookingId: z.string().min(1),
      })
      .parse(event.payload);
    if (!payload.workspaceId) {
      return;
    }
    const scope = { tenantId: event.tenantId, workspaceId: payload.workspaceId };
    const results = await Promise.allSettled([
      this.checkouts.preparationForBooking(scope, payload.bookingId).then(async (preparation) => {
        if (preparation) {
          await this.prepDispatch.dispatchScheduled({ ...scope, sessionId: preparation.sessionId });
        }
      }),
      this.meetings.synchronize({ ...scope, bookingId: payload.bookingId }, true),
    ]);
    const failed = results.find((result) => result.status === "rejected");
    if (failed?.status === "rejected") {
      throw failed.reason;
    }
  }
}
