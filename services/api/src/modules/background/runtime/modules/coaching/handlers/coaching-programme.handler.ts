import { Inject, Injectable } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { EMAIL_SENDER_PORT, type EmailSenderPort } from "@corely/kernel";
import { formatInTimeZone } from "date-fns-tz";
import { z } from "zod";
import {
  CoachingBookingCheckoutStore,
  coachingBookingReceiptUrl,
  PROGRAMME_SCHEDULE_REQUESTED,
} from "../../../../../coaching-engagements/public";
import { CoachingProgrammes } from "../../../../../coaching-engagements/public/programmes";
import {
  WORKSPACE_REPOSITORY_PORT,
  type WorkspaceRepositoryPort,
} from "../../../../../workspaces/public";
import type { EventHandler, OutboxEvent } from "../../outbox/event-handler.interface";

const payloadSchema = z.object({
  workspaceId: z.string().min(1),
  engagementId: z.string().min(1),
});

/** Books the follow-up sessions once a programme is paid and signed, then tells the client. */
@Injectable()
export class CoachingProgrammeScheduleHandler implements EventHandler {
  readonly eventType = PROGRAMME_SCHEDULE_REQUESTED;

  constructor(
    private readonly programmes: CoachingProgrammes,
    private readonly checkouts: CoachingBookingCheckoutStore,
    private readonly env: EnvService,
    @Inject(WORKSPACE_REPOSITORY_PORT) private readonly workspaces: WorkspaceRepositoryPort,
    @Inject(EMAIL_SENDER_PORT) private readonly sender: EmailSenderPort
  ) {}

  async handle(event: OutboxEvent) {
    const { workspaceId, engagementId } = payloadSchema.parse(event.payload);
    const scope = { tenantId: event.tenantId, workspaceId, engagementId };
    await this.programmes.scheduleAll(scope);

    const [checkout, schedule] = await Promise.all([
      this.checkouts.getByEngagement(scope),
      this.programmes.schedule(scope),
    ]);
    if (!checkout || !schedule) {
      return;
    }
    const { sessionCount, timezone, sessions } = schedule;
    const open = sessionCount - sessions.length;
    const workspace = await this.workspaces.getWorkspaceById(scope.tenantId, workspaceId);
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
      tenantId: scope.tenantId,
      to: [checkout.clientEmail],
      subject: "Your coaching programme schedule",
      text: [
        `Your programme has ${sessionCount} sessions. Times are in ${timezone}.`,
        sessions
          .map(
            ({ sequenceNo, startAt }) =>
              `${sequenceNo}. ${formatInTimeZone(startAt, timezone, "EEEE, d MMMM yyyy, HH:mm")}`
          )
          .join("\n"),
        open > 0
          ? `${open === 1 ? "1 session has" : `${open} sessions have`} no time yet. Your coach will arrange ${open === 1 ? "it" : "them"} with you.`
          : "",
        receiptUrl ? `See your current schedule: ${receiptUrl}` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      idempotencyKey: `coaching-programme-schedule:${engagementId}`,
    });
  }
}
