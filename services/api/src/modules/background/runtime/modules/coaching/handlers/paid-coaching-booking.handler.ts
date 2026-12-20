import { Inject, Injectable, Logger } from "@nestjs/common";
import { EMAIL_SENDER_PORT, type EmailSenderPort } from "@corely/kernel";
import { EnvService } from "@corely/config";
import { z } from "zod";
import {
  WORKSPACE_REPOSITORY_PORT,
  type WorkspaceRepositoryPort,
} from "../../../../../workspaces/public";
import {
  CoachingBookingCheckoutStore,
  CoachingSignedAgreement,
  coachingBookingReceiptUrl,
  PAID_BOOKING_CONFIRMATION_EMAIL,
  PAID_BOOKING_RELEASED,
  PAID_BOOKING_RECHECK,
  paidBookingRecheckSchema,
  PaidCoachingBookingResolution,
} from "../../../../../coaching-engagements/public";
import { USER_REPOSITORY_TOKEN, type UserRepositoryPort } from "../../../../../identity/public";
import type { EventHandler, OutboxEvent } from "../../outbox/event-handler.interface";

const scopeSchema = z.object({ workspaceId: z.string().min(1), engagementId: z.string().min(1) });

@Injectable()
export class PaidCoachingExpiryRunner {
  private readonly logger = new Logger(PaidCoachingExpiryRunner.name);

  private afterEngagementId: string | null = null;

  constructor(private readonly resolution: PaidCoachingBookingResolution) {}

  async expire(limit: number) {
    const batchSize = Math.min(100, limit);
    const due = await this.resolution.due(batchSize, this.afterEngagementId);
    this.afterEngagementId = due.length === batchSize ? (due.at(-1)?.engagementId ?? null) : null;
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
export class PaidCoachingDeadlineHandler implements EventHandler {
  readonly eventType = PAID_BOOKING_RECHECK;
  private readonly logger = new Logger(PaidCoachingDeadlineHandler.name);

  constructor(private readonly resolution: PaidCoachingBookingResolution) {}

  async handle(event: OutboxEvent) {
    const { workspaceId, engagementId, deadline, dueAt } = paidBookingRecheckSchema.parse(
      event.payload
    );
    await this.resolution.resolve({ tenantId: event.tenantId, workspaceId, engagementId });
    this.logger.log({
      event: "coaching.booking.deadline.processed",
      deadline,
      lagMs: Math.max(0, Date.now() - Date.parse(dueAt)),
    });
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
    private readonly env: EnvService,
    @Inject(WORKSPACE_REPOSITORY_PORT) private readonly workspaces: WorkspaceRepositoryPort,
    @Inject(EMAIL_SENDER_PORT) private readonly sender: EmailSenderPort,
    @Inject(USER_REPOSITORY_TOKEN) private readonly users: UserRepositoryPort
  ) {}

  async handle(event: OutboxEvent) {
    const { workspaceId, engagementId, bookingId } = scopeSchema
      .extend({
        bookingId: z.string().min(1),
      })
      .parse(event.payload);
    const scope = { tenantId: event.tenantId, workspaceId, engagementId };
    const [checkout, bytes, workspace] = await Promise.all([
      this.checkouts.getByEngagement(scope),
      this.agreements.read(scope),
      this.workspaces.getWorkspaceById(scope.tenantId, workspaceId),
    ]);
    if (!checkout || !bytes) {
      throw new Error("Confirmed coaching booking is missing its agreement");
    }
    const documentsUrl =
      workspace?.slug && this.env.WEB_BASE_URL
        ? new URL(
            "/w/" +
              encodeURIComponent(workspace.slug) +
              "/coaching-documents/" +
              encodeURIComponent(engagementId),
            this.env.WEB_BASE_URL
          )
        : null;
    const receiptUrl =
      workspace?.slug && this.env.WEB_BASE_URL
        ? coachingBookingReceiptUrl(
            this.env.WEB_BASE_URL,
            workspace.slug,
            checkout.serviceOfferingId,
            engagementId
          )
        : null;
    await this.sender.sendEmail({
      tenantId: event.tenantId,
      to: [checkout.clientEmail],
      subject: "Your coaching booking is confirmed",
      text:
        "Your booking is confirmed. Your signed coaching agreement is attached." +
        (receiptUrl ? "\n\nView your appointment: " + receiptUrl : "") +
        (documentsUrl ? "\n\nDownload your session documents: " + documentsUrl : ""),
      attachments: [
        {
          filename: "coaching-agreement.pdf",
          mimeType: "application/pdf",
          content: bytes,
        },
      ],
      idempotencyKey: "coaching-booking-confirmed:" + bookingId,
    });
    if (this.env.WEB_BASE_URL) {
      const coach = await this.users.findById(checkout.coachUserId);
      if (coach?.isActive()) {
        const url = new URL(
          `/booking/bookings/${encodeURIComponent(bookingId)}`,
          this.env.WEB_BASE_URL
        );
        await this.sender.sendEmail({
          tenantId: event.tenantId,
          to: [coach.getEmail().getValue()],
          subject: "Set up the meeting for a confirmed booking",
          text: `Open the confirmed appointment to set up its meeting link.\n\n${url}`,
          idempotencyKey: "coaching-booking-host:" + bookingId,
        });
      }
    }
  }
}
