import {
  PaidCoachingPrepAccess,
  coachingPrepDueAt,
  coachingSessionTimes,
  enqueuePaidCoachingPrep,
} from "../../../../../coaching-engagements/public";
import { Inject, Injectable } from "@nestjs/common";
import {
  CUSTOMER_QUERY_PORT,
  type CustomerQueryPort,
} from "../../../../../party/application/ports/customer-query.port";
import {
  CLOCK_PORT_TOKEN,
  EMAIL_SENDER_PORT,
  ID_GENERATOR_TOKEN,
  OUTBOX_PORT,
  type OutboxPort,
  UNIT_OF_WORK,
  type UnitOfWorkPort,
  type ClockPort,
  type EmailSenderPort,
  type IdGeneratorPort,
} from "@corely/kernel";
import { EnvService } from "@corely/config";
import { PrismaCoachingEngagementRepositoryAdapter } from "../../../../../coaching-engagements/infrastructure/persist/prisma-coaching-engagement-repository.adapter";
import { isFullyRefunded } from "../../../../../coaching-engagements/domain/coaching-state.machine";
import { COACHING_EVENTS } from "@corely/contracts";
import {
  createCoachingAccessToken,
  hashCoachingAccessToken,
} from "../../../../../coaching-engagements/domain/coaching-tokens";
import { buildAbsoluteUrl, buildEmailMessage } from "../coaching-workflow.helpers";

type PrepSession = { tenantId: string; workspaceId: string; sessionId: string };

@Injectable()
export class PrepFormDispatchService {
  constructor(
    private readonly repo: PrismaCoachingEngagementRepositoryAdapter,
    @Inject(CUSTOMER_QUERY_PORT) private readonly customerQuery: CustomerQueryPort,
    @Inject(EMAIL_SENDER_PORT) private readonly emailSender: EmailSenderPort,
    @Inject(ID_GENERATOR_TOKEN) private readonly idGenerator: IdGeneratorPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    private readonly env: EnvService,
    private readonly prepAccess: PaidCoachingPrepAccess,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort
  ) {}

  dispatchScheduled(params: PrepSession) {
    return this.dispatchIfDue(params, true);
  }

  async dispatchIfDue(
    params: PrepSession & { now?: Date },
    scheduleFuture = false
  ): Promise<"sent" | "not_due" | "skipped"> {
    const now = params.now ?? this.clock.now();
    const session = await this.repo.findSessionById(
      params.tenantId,
      params.workspaceId,
      params.sessionId
    );
    if (!session || session.prepRequestedAt || session.prepSubmittedAt) {
      return "skipped";
    }

    const { engagement } = session;
    const access = await this.prepAccess.resolve(
      {
        tenantId: params.tenantId,
        workspaceId: params.workspaceId,
        engagementId: engagement.id,
      },
      session
    );
    if (access.kind === "unavailable") {
      return "skipped";
    }
    if (
      session.status !== "scheduled" ||
      (access.kind === "legacy" && !engagement.offer.prepFormTemplate)
    ) {
      return "skipped";
    }
    if (engagement.offer.paymentRequired && engagement.paymentStatus !== "captured") {
      return "skipped";
    }
    if (engagement.offer.contractRequired && engagement.contractStatus !== "signed") {
      return "skipped";
    }

    const startAt =
      access.kind === "confirmed"
        ? coachingSessionTimes(session, access.appointment.hold, access.appointment.booking).startAt
        : session.startAt;
    const dueAt = coachingPrepDueAt(
      startAt,
      access.kind === "confirmed"
        ? access.config.hoursBeforeSession
        : engagement.offer.prepFormSendHoursBeforeSession
    );
    if (access.kind === "confirmed" && now >= startAt) {
      return "skipped";
    }
    if (now < dueAt) {
      if (access.kind === "confirmed" && scheduleFuture) {
        await enqueuePaidCoachingPrep(
          this.outbox,
          { ...params, engagementId: engagement.id },
          dueAt
        );
      }
      return "not_due";
    }

    if (access.kind === "confirmed") {
      // A refund leaves the engagement and its appointments in place until the coach cancels them.
      const payment = await this.repo.findLatestPaymentByEngagement(params.tenantId, engagement.id);
      if (payment && isFullyRefunded(payment)) {
        return "skipped";
      }
      const proposed = createCoachingAccessToken();
      const token = await this.repo.reservePrepToken(params, {
        raw: proposed,
        hash: hashCoachingAccessToken(proposed),
      });
      if (!token) {
        return "skipped";
      }
      const formUrl = buildAbsoluteUrl(
        this.env.WEB_BASE_URL ?? this.env.API_BASE_URL ?? "http://localhost:5173",
        "/coaching/prep/" + encodeURIComponent(session.id) + "#" + encodeURIComponent(token)
      );
      const { emailSubject, emailBody, hoursBeforeSession } = access.config;
      const message = buildEmailMessage({
        heading: emailSubject,
        body: emailBody.split(/\r?\n/),
        ctaLabel: "Open preparation form",
        ctaUrl: formUrl,
      });
      await this.emailSender.sendEmail({
        tenantId: params.tenantId,
        to: [access.clientEmail],
        subject: emailSubject,
        html: message.html,
        text: message.text,
        idempotencyKey: "coaching-prep-request:" + session.id,
      });
      await this.uow.withinTransaction(async (tx) => {
        if (await this.repo.markPrepRequested(params, now, tx)) {
          await this.repo.createTimelineEntry(
            {
              id: this.idGenerator.newId(),
              tenantId: params.tenantId,
              workspaceId: params.workspaceId,
              engagementId: engagement.id,
              eventType: COACHING_EVENTS.PREP_FORM_REQUESTED,
              stateFrom: engagement.status,
              stateTo: engagement.status,
              actorUserId: null,
              metadata: {
                sessionId: session.id,
                dueAt: dueAt.toISOString(),
                leadHours: hoursBeforeSession,
              },
              occurredAt: now,
              createdAt: now,
            },
            tx
          );
        }
      });
      return "sent";
    }

    const token = createCoachingAccessToken();
    session.prepAccessToken = token;
    session.prepAccessTokenHash = hashCoachingAccessToken(token);
    session.prepRequestedAt = now;
    session.updatedAt = now;
    await this.repo.updateSession(session);

    await this.repo.createTimelineEntry({
      id: this.idGenerator.newId(),
      tenantId: params.tenantId,
      workspaceId: params.workspaceId,
      engagementId: engagement.id,
      eventType: COACHING_EVENTS.PREP_FORM_REQUESTED,
      stateFrom: engagement.status,
      stateTo: engagement.status,
      actorUserId: null,
      metadata: {
        sessionId: session.id,
        dueAt: dueAt.toISOString(),
        leadHours: engagement.offer.prepFormSendHoursBeforeSession ?? 0,
      },
      occurredAt: now,
      createdAt: now,
    });

    const customer = await this.customerQuery.getCustomerBillingSnapshot(
      params.tenantId,
      engagement.clientPartyId
    );
    if (!customer?.email) {
      return "sent";
    }

    const formUrl = buildAbsoluteUrl(
      this.env.API_BASE_URL ?? "http://localhost:3000",
      `/coaching/public/prep/${session.id}/${token}`
    );
    const message = buildEmailMessage({
      heading: "Complete your pre-coaching form",
      body: ["Please complete the pre-session questionnaire before your coaching session."],
      ctaLabel: "Open prep form",
      ctaUrl: formUrl,
    });

    await this.emailSender.sendEmail({
      tenantId: params.tenantId,
      to: [customer.email],
      subject: "Complete your pre-coaching form",
      html: message.html,
      text: message.text,
      idempotencyKey: `coaching-prep-request:${session.id}`,
    });

    return "sent";
  }
}
