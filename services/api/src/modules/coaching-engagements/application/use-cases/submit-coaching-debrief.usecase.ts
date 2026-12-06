import {
  AUDIT_PORT,
  BaseUseCase,
  OUTBOX_PORT,
  UNIT_OF_WORK,
  ValidationError,
  type AuditPort,
  type ClockPort,
  type IdGeneratorPort,
  type LoggerPort,
  type OutboxPort,
  type Result,
  type UnitOfWorkPort,
  type TransactionContext,
  type UseCaseContext,
  type UseCaseError,
  err,
  ok,
} from "@corely/kernel";
import {
  type SubmitCoachingDebriefInput,
  type SubmitCoachingDebriefOutput,
  COACHING_EVENTS,
} from "@corely/contracts";
import { buildSimplePdf } from "../../domain/simple-pdf";
import { hashCoachingAccessToken } from "../../domain/coaching-tokens";
import { validCoachingAnswers } from "../../domain/coaching-questionnaire-validation";
import { type CoachingArtifactService } from "../../infrastructure/documents/coaching-artifact.service";
import { toCoachingEngagementDto, toCoachingSessionDto } from "../mappers/coaching-dto.mapper";
import { type CoachingEngagementRepositoryPort } from "../ports/coaching-engagement-repository.port";

export class SubmitCoachingDebriefUseCase extends BaseUseCase<
  SubmitCoachingDebriefInput,
  SubmitCoachingDebriefOutput
> {
  constructor(
    private readonly deps: {
      logger: LoggerPort;
      repo: CoachingEngagementRepositoryPort & {
        lockSession(tenantId: string, sessionId: string, tx: TransactionContext): Promise<void>;
      };
      artifactService: CoachingArtifactService;
      idGenerator: IdGeneratorPort;
      clock: ClockPort;
      audit: AuditPort;
      outbox: OutboxPort;
      uow: UnitOfWorkPort;
    }
  ) {
    super({ logger: deps.logger });
  }

  protected async handle(
    input: SubmitCoachingDebriefInput,
    ctx: UseCaseContext
  ): Promise<Result<SubmitCoachingDebriefOutput, UseCaseError>> {
    const { tenantId, workspaceId } = ctx;
    if (!tenantId || !workspaceId) {
      return err(new ValidationError("tenantId and workspaceId are required"));
    }
    return this.deps.uow.withinTransaction(async (tx) => {
      await this.deps.repo.lockSession(tenantId, input.sessionId, tx);
      const session = await this.deps.repo.findSessionByDebriefTokenHash(
        tenantId,
        input.sessionId,
        hashCoachingAccessToken(input.token),
        tx
      );
      if (
        !session ||
        session.workspaceId !== workspaceId ||
        session.status !== "completed" ||
        !session.engagement.offer.debriefTemplate
      ) {
        return err(new ValidationError("Invalid debrief token"));
      }
      const snapshot = () =>
        ok({
          submitted: true as const,
          session: toCoachingSessionDto(session),
          engagement: {
            ...toCoachingEngagementDto(session.engagement, session.engagement.offer),
            latestSummary: null,
          },
        });
      if (session.debriefSubmittedAt) {
        return snapshot();
      }
      if (!validCoachingAnswers(session.engagement.offer.debriefTemplate, input.answers)) {
        return err(new ValidationError("Debrief answers do not match the questionnaire"));
      }

      const now = this.deps.clock.now();
      const document = await this.deps.artifactService.createPdfArtifact({
        tenantId,
        title: `Coaching Debrief ${session.id}`,
        objectPath: `engagements/${session.engagement.id}/sessions/${session.id}/debrief`,
        links: [
          { entityType: "COACHING_ENGAGEMENT", entityId: session.engagement.id },
          { entityType: "COACHING_SESSION", entityId: session.id },
        ],
        bytes: buildSimplePdf([
          `Debrief response for session ${session.id}`,
          `Submitted by: ${input.submittedByName ?? "Unknown"}`,
          `Submitted at: ${now.toISOString()}`,
          ...Object.entries(input.answers).map(
            ([key, value]) => `${key}: ${JSON.stringify(value)}`
          ),
        ]),
      });

      const previousStatus = session.engagement.status;
      session.debriefSubmittedAt = now;
      session.debriefDocumentId = document.documentId;
      session.updatedAt = now;
      session.engagement.status = "completed";
      session.engagement.updatedAt = now;

      await this.deps.repo.updateSession(session, tx);
      await this.deps.repo.updateEngagement(session.engagement, tx);
      await this.deps.repo.createTimelineEntry(
        {
          id: this.deps.idGenerator.newId(),
          tenantId: ctx.tenantId!,
          workspaceId: ctx.workspaceId!,
          engagementId: session.engagement.id,
          eventType: COACHING_EVENTS.DEBRIEF_SUBMITTED,
          stateFrom: previousStatus,
          stateTo: session.engagement.status,
          actorUserId: null,
          metadata: { sessionId: session.id, documentId: document.documentId },
          occurredAt: now,
          createdAt: now,
        },
        tx
      );
      await this.deps.audit.log(
        {
          tenantId: ctx.tenantId!,
          userId: "public",
          action: "coaching.debrief.submitted",
          entityType: "CoachingSession",
          entityId: session.id,
          metadata: { documentId: document.documentId },
        },
        tx
      );
      await this.deps.outbox.enqueue(
        {
          tenantId: ctx.tenantId!,
          eventType: COACHING_EVENTS.DEBRIEF_SUBMITTED,
          correlationId: ctx.correlationId,
          payload: {
            workspaceId: ctx.workspaceId!,
            engagementId: session.engagement.id,
            sessionId: session.id,
            documentId: document.documentId,
          },
        },
        tx
      );
      return snapshot();
    });
  }
}
