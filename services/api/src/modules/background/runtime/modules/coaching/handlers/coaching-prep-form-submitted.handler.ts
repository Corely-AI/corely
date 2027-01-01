import { USER_REPOSITORY_TOKEN, type UserRepositoryPort } from "../../../../../identity/public";
import { PaidCoachingPrepAccess } from "../../../../../coaching-engagements/public";
import { BookingMeetings } from "../../../../../booking/public";
import { CoachingMeetingReadyHandler } from "../../booking/booking-meeting.handler";
import { Inject, Injectable } from "@nestjs/common";
import {
  CUSTOMER_QUERY_PORT,
  type CustomerQueryPort,
} from "../../../../../party/application/ports/customer-query.port";
import {
  EMAIL_SENDER_PORT,
  OUTBOX_PORT,
  ID_GENERATOR_TOKEN,
  CLOCK_PORT_TOKEN,
  UNIT_OF_WORK,
  type UnitOfWorkPort,
  type ClockPort,
  type EmailSenderPort,
  type IdGeneratorPort,
  type OutboxPort,
} from "@corely/kernel";
import { EnvService } from "@corely/config";
import { EventHandler, OutboxEvent } from "../../outbox/event-handler.interface";
import { PrismaCoachingEngagementRepositoryAdapter } from "../../../../../coaching-engagements/infrastructure/persist/prisma-coaching-engagement-repository.adapter";
import { COACHING_EVENTS, type CoachingPrepFormSubmittedEvent } from "@corely/contracts";
import {
  buildEmailMessage,
  buildLocalizedOfferTitle,
  maybeIssueMeetingLink,
} from "../coaching-workflow.helpers";

@Injectable()
export class CoachingPrepFormSubmittedHandler implements EventHandler {
  readonly eventType = COACHING_EVENTS.PREP_FORM_SUBMITTED;

  constructor(
    private readonly repo: PrismaCoachingEngagementRepositoryAdapter,
    @Inject(CUSTOMER_QUERY_PORT) private readonly customerQuery: CustomerQueryPort,
    @Inject(EMAIL_SENDER_PORT) private readonly emailSender: EmailSenderPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort,
    @Inject(ID_GENERATOR_TOKEN) private readonly idGenerator: IdGeneratorPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    private readonly env: EnvService,
    private readonly prepAccess: PaidCoachingPrepAccess,
    @Inject(USER_REPOSITORY_TOKEN) private readonly users: UserRepositoryPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    private readonly meetings: BookingMeetings,
    private readonly meetingReady: CoachingMeetingReadyHandler
  ) {}

  async handle(event: OutboxEvent): Promise<void> {
    const payload = event.payload as CoachingPrepFormSubmittedEvent;
    const session = await this.repo.findSessionById(
      event.tenantId,
      payload.workspaceId,
      payload.sessionId
    );
    if (!session) {
      return;
    }

    if (
      session.engagement.paymentStatus !== "captured" ||
      session.engagement.contractStatus !== "signed"
    ) {
      return;
    }

    const access = await this.prepAccess.resolve(
      {
        tenantId: event.tenantId,
        workspaceId: payload.workspaceId,
        engagementId: session.engagementId,
      },
      session
    );
    if (access.kind === "unavailable") {
      return;
    }
    if (access.kind === "confirmed") {
      if (
        !session.prepSubmittedAt ||
        session.prepDocumentId !== payload.documentId ||
        session.engagementId !== payload.engagementId
      ) {
        return;
      }

      const scope = {
        tenantId: event.tenantId,
        workspaceId: payload.workspaceId,
        engagementId: session.engagementId,
      };
      const ready = await this.uow.withinTransaction(async (tx) => {
        await this.prepAccess.lock(scope, tx);
        await this.repo.lockSession(event.tenantId, payload.sessionId, tx);
        const current = await this.repo.findSessionById(
          event.tenantId,
          payload.workspaceId,
          payload.sessionId,
          tx
        );
        if (!current) {
          return null;
        }
        const authorization = await this.prepAccess.resolve(scope, current, tx);
        if (
          current.status !== "scheduled" ||
          !current.prepSubmittedAt ||
          current.prepDocumentId !== payload.documentId ||
          current.engagement.paymentStatus !== "captured" ||
          current.engagement.contractStatus !== "signed" ||
          authorization.kind !== "confirmed"
        ) {
          return null;
        }
        const bookingId = authorization.appointment.booking.id;
        const { allowsServiceLink } = await this.meetings.linkForGuest({ ...scope, bookingId }, tx);
        const configuredLink = allowsServiceLink ? authorization.config.meetingUrl : undefined;
        const legacyMeetingLink = configuredLink
          ? await maybeIssueMeetingLink({
              baseUrl: this.env.API_BASE_URL ?? "http://localhost:3000",
              configuredMeetingLink: configuredLink,
              repo: this.repo,
              outbox: this.outbox,
              idGenerator: this.idGenerator,
              clock: this.clock,
              tenantId: event.tenantId,
              workspaceId: payload.workspaceId,
              correlationId: event.correlationId,
              engagement: current.engagement,
              session: current,
              tx,
            })
          : null;
        return {
          legacyMeetingLink,
          bookingId,
          clientEmail: authorization.clientEmail,
          coachUserId: authorization.coachUserId,
        };
      });
      if (!ready) {
        return;
      }

      if (ready.legacyMeetingLink) {
        const clientMessage = buildEmailMessage({
          heading: "Your coaching session is ready",
          body: ["Your coach has received the preparation questionnaire."],
          ctaLabel: "Join your coaching session",
          ctaUrl: ready.legacyMeetingLink,
        });
        await this.emailSender.sendEmail({
          tenantId: event.tenantId,
          to: [ready.clientEmail],
          subject: "Your coaching session is ready",
          ...clientMessage,
          idempotencyKey: "coaching-meeting:" + session.id,
        });
      } else {
        await this.meetingReady.send({ ...scope, bookingId: ready.bookingId });
      }
      const coach = await this.users.findById(ready.coachUserId);
      if (coach?.isActive()) {
        const coachMessage = buildEmailMessage({
          heading: "Coaching preparation received",
          body: [
            "The client completed their pre-session questionnaire. Review their answers in Backoffice.",
          ],
          ctaLabel: "View client in CRM",
          ctaUrl: new URL(
            "/crm/contacts/" + encodeURIComponent(session.engagement.clientPartyId),
            this.env.WEB_BASE_URL ?? "http://localhost:5173"
          ).toString(),
        });
        await this.emailSender.sendEmail({
          tenantId: event.tenantId,
          to: [coach.getEmail().getValue()],
          subject: "Coaching preparation received",
          ...coachMessage,
          idempotencyKey: "coaching-prep-coach:" + session.id,
        });
      }
      return;
    }

    const meetingLink = await maybeIssueMeetingLink({
      baseUrl: this.env.API_BASE_URL ?? "http://localhost:3000",
      repo: this.repo,
      outbox: this.outbox,
      idGenerator: this.idGenerator,
      clock: this.clock,
      tenantId: event.tenantId,
      workspaceId: payload.workspaceId,
      correlationId: event.correlationId,
      engagement: session.engagement,
      session,
    });

    const customer = await this.customerQuery.getCustomerBillingSnapshot(
      event.tenantId,
      session.engagement.clientPartyId
    );
    if (customer?.email) {
      const message = buildEmailMessage({
        heading: "Your coaching session is ready",
        body: [
          `Prep is complete for "${buildLocalizedOfferTitle(session.engagement)}".`,
          `Meeting link: ${meetingLink}`,
        ],
      });
      await this.emailSender.sendEmail({
        tenantId: event.tenantId,
        to: [customer.email],
        subject: "Your coaching session is ready",
        html: message.html,
        text: message.text,
        idempotencyKey: `coaching-meeting:${session.engagement.id}:${session.id}`,
      });
    }
  }
}
