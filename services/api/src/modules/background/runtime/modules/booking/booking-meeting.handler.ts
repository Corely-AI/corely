import { Inject, Injectable } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { EMAIL_SENDER_PORT, type EmailSenderPort } from "@corely/kernel";
import { z } from "zod";
import {
  BOOKING_MEETING_CALENDAR_CLEANUP,
  BOOKING_MEETING_CHANGED,
  BOOKING_MEETING_RECONCILE,
  BookingMeetings,
} from "../../../../booking/public";
import {
  coachingBookingReceiptUrl,
  PaidCoachingMeetings,
} from "../../../../coaching-engagements/public";
import {
  WORKSPACE_REPOSITORY_PORT,
  type WorkspaceRepositoryPort,
} from "../../../../workspaces/public";
import type { EventHandler, OutboxEvent } from "../outbox/event-handler.interface";

const bookingScopeSchema = z.object({
  workspaceId: z.string().min(1),
  bookingId: z.string().min(1),
});

const calendarCleanupSchema = bookingScopeSchema.extend({
  calendarEvent: z.object({
    userId: z.string().min(1),
    accountId: z.string().min(1),
    eventId: z.string().min(1),
  }),
});

@Injectable()
export class CoachingMeetingReadyHandler implements EventHandler {
  readonly eventType = BOOKING_MEETING_CHANGED;

  constructor(
    private readonly meetings: PaidCoachingMeetings,
    private readonly env: EnvService,
    @Inject(WORKSPACE_REPOSITORY_PORT) private readonly workspaces: WorkspaceRepositoryPort,
    @Inject(EMAIL_SENDER_PORT) private readonly sender: EmailSenderPort
  ) {}

  async handle(event: OutboxEvent) {
    const { workspaceId, bookingId } = bookingScopeSchema.parse(event.payload);
    await this.send({ tenantId: event.tenantId, workspaceId, bookingId });
  }

  async send(scope: { tenantId: string; workspaceId: string; bookingId: string }) {
    const notice = await this.meetings.readyNotice(scope, scope.bookingId);
    if (!notice || !this.env.WEB_BASE_URL) {
      return;
    }
    const workspace = await this.workspaces.getWorkspaceById(scope.tenantId, scope.workspaceId);
    if (!workspace?.slug) {
      return;
    }
    const url = coachingBookingReceiptUrl(
      this.env.WEB_BASE_URL,
      workspace.slug,
      notice.serviceId,
      notice.engagementId
    );
    await this.sender.sendEmail({
      tenantId: scope.tenantId,
      to: [notice.clientEmail],
      subject: "Your appointment meeting link is ready",
      text: `Open your appointment to join online.\n\n${url}`,
      idempotencyKey: `booking-meeting:${scope.bookingId}:${notice.version}`,
    });
  }
}

export function createBookingMeetingScheduleHandlers(meetings: BookingMeetings): EventHandler[] {
  const scheduleHandlers = ["booking.cancelled", BOOKING_MEETING_RECONCILE].map<EventHandler>(
    (eventType) => ({
      eventType,
      async handle(event) {
        const scope = bookingScopeSchema.safeParse(event.payload);
        if (scope.success) {
          await meetings.synchronize(
            {
              workspaceId: scope.data.workspaceId,
              bookingId: scope.data.bookingId,
              tenantId: event.tenantId,
            },
            eventType === BOOKING_MEETING_RECONCILE
          );
        }
      },
    })
  );
  return [
    ...scheduleHandlers,
    {
      eventType: BOOKING_MEETING_CALENDAR_CLEANUP,
      async handle(event) {
        const {
          bookingId,
          workspaceId,
          calendarEvent: { eventId, accountId, userId },
        } = calendarCleanupSchema.parse(event.payload);
        await meetings.cleanupCalendarEvent(
          { bookingId, workspaceId, tenantId: event.tenantId },
          { eventId, accountId, userId }
        );
      },
    },
  ];
}
