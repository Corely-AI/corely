import { Inject, Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { EMAIL_SENDER_PORT, type EmailSenderPort } from "@corely/kernel";
import { z } from "zod";
import {
  CoachingBookingCheckoutStore,
  CoachingSignedAgreement,
  PAID_BOOKING_CONFIRMATION_EMAIL,
  PAID_BOOKING_RELEASED,
  PaidCoachingBookingResolution,
} from "../../../../../coaching-engagements/public";
import type { EventHandler, OutboxEvent } from "../../outbox/event-handler.interface";

const scopeSchema = z.object({ workspaceId: z.string().min(1), engagementId: z.string().min(1) });

@Injectable()
export class PaidCoachingExpiryRunner {
  private readonly logger = new Logger(PaidCoachingExpiryRunner.name);

  constructor(private readonly resolution: PaidCoachingBookingResolution) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async expire() {
    const due = await this.resolution.due();
    for (const scope of due) {
      try {
        await this.resolution.resolve(scope);
      } catch (error) {
        this.logger.error("Could not reconcile paid coaching booking " + scope.engagementId, error);
      }
    }
  }
}

@Injectable()
export class PaidCoachingReleasedHandler implements EventHandler {
  readonly eventType = PAID_BOOKING_RELEASED;
  constructor(private readonly resolution: PaidCoachingBookingResolution) {}

  async handle(event: OutboxEvent) {
    const { workspaceId, engagementId, paymentId } = scopeSchema
      .extend({
        paymentId: z.string().min(1),
      })
      .parse(event.payload);
    await this.resolution.refund(
      { tenantId: event.tenantId, workspaceId, engagementId },
      paymentId
    );
  }
}

@Injectable()
export class PaidCoachingConfirmedHandler implements EventHandler {
  readonly eventType = PAID_BOOKING_CONFIRMATION_EMAIL;
  constructor(
    private readonly checkouts: CoachingBookingCheckoutStore,
    private readonly agreements: CoachingSignedAgreement,
    @Inject(EMAIL_SENDER_PORT) private readonly sender: EmailSenderPort
  ) {}

  async handle(event: OutboxEvent) {
    const { workspaceId, engagementId, bookingId } = scopeSchema
      .extend({
        bookingId: z.string().min(1),
      })
      .parse(event.payload);
    const scope = { tenantId: event.tenantId, workspaceId, engagementId };
    const [checkout, bytes] = await Promise.all([
      this.checkouts.getByEngagement(scope),
      this.agreements.read(scope),
    ]);
    if (!checkout || !bytes) {
      throw new Error("Confirmed coaching booking is missing its agreement");
    }
    await this.sender.sendEmail({
      tenantId: event.tenantId,
      to: [checkout.clientEmail],
      subject: "Your coaching booking is confirmed",
      text: "Your booking is confirmed. Your signed coaching agreement is attached.",
      attachments: [
        {
          filename: "coaching-agreement.pdf",
          mimeType: "application/pdf",
          content: bytes,
        },
      ],
      idempotencyKey: "coaching-booking-confirmed:" + bookingId,
    });
  }
}
