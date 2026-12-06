import { Inject, Injectable } from "@nestjs/common";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import {
  CUSTOMER_QUERY_PORT,
  type CustomerQueryPort,
} from "../../../../../party/application/ports/customer-query.port";
import {
  EMAIL_SENDER_PORT,
  UNIT_OF_WORK,
  type ClockPort,
  type EmailSenderPort,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { CLOCK_PORT_TOKEN } from "@corely/kernel";
import { EnvService } from "@corely/config";
import { EventHandler, OutboxEvent } from "../../outbox/event-handler.interface";
import { PrismaCoachingEngagementRepositoryAdapter } from "../../../../../coaching-engagements/infrastructure/persist/prisma-coaching-engagement-repository.adapter";
import { COACHING_EVENTS, CoachingDebriefRequestedEventSchema } from "@corely/contracts";
import {
  createCoachingAccessToken,
  hashCoachingAccessToken,
} from "../../../../../coaching-engagements/domain/coaching-tokens";
import { buildAbsoluteUrl, buildEmailMessage } from "../coaching-workflow.helpers";
import {
  CoachingBookingCheckoutStore,
  coachingSessionStorage,
} from "../../../../../coaching-engagements/public";

@Injectable()
export class CoachingDebriefRequestedHandler implements EventHandler {
  readonly eventType = COACHING_EVENTS.DEBRIEF_REQUESTED;

  constructor(
    private readonly repo: PrismaCoachingEngagementRepositoryAdapter,
    @Inject(CUSTOMER_QUERY_PORT) private readonly customerQuery: CustomerQueryPort,
    @Inject(EMAIL_SENDER_PORT) private readonly emailSender: EmailSenderPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(EXT_KV_PORT) private readonly privateStorage: ExtKvPort,
    @Inject(UNIT_OF_WORK) private readonly unitOfWork: UnitOfWorkPort,
    private readonly env: EnvService,
    private readonly checkouts: CoachingBookingCheckoutStore
  ) {}

  async handle(event: OutboxEvent): Promise<void> {
    const { workspaceId, sessionId } = CoachingDebriefRequestedEventSchema.parse(event.payload);
    const { tenantId } = event;
    const prepared = await this.unitOfWork.withinTransaction(async (tx) => {
      await this.repo.lockSession(tenantId, sessionId, tx);
      const session = await this.repo.findSessionById(tenantId, workspaceId, sessionId, tx);
      if (
        !session ||
        session.status !== "completed" ||
        session.debriefRequestedAt ||
        !session.engagement.offer.debriefTemplate
      ) {
        return null;
      }

      const key = coachingSessionStorage(tenantId, workspaceId, sessionId, "debrief-delivery");
      const pending = await this.privateStorage.get(key, tx);
      const token =
        typeof pending?.value === "string" ? pending.value : createCoachingAccessToken();
      if (!pending) {
        await this.privateStorage.set({ ...key, value: token }, tx);
      }
      session.debriefAccessTokenHash = hashCoachingAccessToken(token);
      session.updatedAt = this.clock.now();
      await this.repo.updateSession(session, tx);
      return {
        token,
        clientPartyId: session.engagement.clientPartyId,
        engagementId: session.engagement.id,
      };
    });
    if (!prepared) {
      return;
    }

    const checkout = await this.checkouts.getByEngagement({
      tenantId,
      workspaceId,
      engagementId: prepared.engagementId,
    });
    const email =
      checkout?.clientEmail ??
      (await this.customerQuery.getCustomerBillingSnapshot(tenantId, prepared.clientPartyId))
        ?.email;
    if (!email) {
      throw new Error("Coaching debrief recipient email is unavailable");
    }

    const formUrl = buildAbsoluteUrl(
      this.env.WEB_BASE_URL ?? "http://localhost:8080",
      `/coaching/debrief/${encodeURIComponent(sessionId)}#${prepared.token}`
    );
    const subject = checkout?.debrief?.emailSubject ?? "Complete your coaching debrief";
    const body =
      checkout?.debrief?.emailBody ??
      "Your session is complete. Please share your feedback and debrief notes.";
    const message = buildEmailMessage({
      heading: subject,
      body: body.split(/\r?\n/),
      ctaLabel: "Open debrief form",
      ctaUrl: formUrl,
    });

    await this.emailSender.sendEmail({
      tenantId,
      to: [email],
      subject,
      html: message.html,
      text: message.text,
      idempotencyKey: `coaching-debrief-request:${sessionId}`,
    });

    await this.unitOfWork.withinTransaction(async (tx) => {
      await this.repo.lockSession(tenantId, sessionId, tx);
      const session = await this.repo.findSessionById(tenantId, workspaceId, sessionId, tx);
      if (session?.status === "completed" && !session.debriefRequestedAt) {
        session.debriefRequestedAt = this.clock.now();
        session.updatedAt = session.debriefRequestedAt;
        await this.repo.updateSession(session, tx);
      }
    });
    await this.privateStorage.delete(
      coachingSessionStorage(tenantId, workspaceId, sessionId, "debrief-delivery")
    );
  }
}
