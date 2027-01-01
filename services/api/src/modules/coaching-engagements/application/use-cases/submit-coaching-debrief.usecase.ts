import {
  BaseUseCase,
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
  isErr,
  ok,
} from "@corely/kernel";
import {
  type SubmitCoachingDebriefInput,
  type SubmitCoachingDebriefOutput,
  COACHING_EVENTS,
} from "@corely/contracts";
import type { ExtKvPort } from "@corely/data";
import { statusAfterDebrief } from "../../domain/coaching-programme";
import { readableAnswers } from "../../domain/readable-answers";
import type { CoachingBookingCheckoutStore } from "../../infrastructure/persist/coaching-booking-checkout.store";
import { coachingSessionStorage } from "../coaching-session-private-storage";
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
      checkouts: Pick<CoachingBookingCheckoutStore, "getByEngagement">;
      privateStorage: Pick<ExtKvPort, "set">;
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
    const tokenHash = hashCoachingAccessToken(input.token);
    const readSubmission = async (tx?: TransactionContext) => {
      const session = await this.deps.repo.findSessionByDebriefTokenHash(
        tenantId,
        input.sessionId,
        tokenHash,
        tx
      );
      const template = session?.engagement.offer.debriefTemplate;
      if (
        !session ||
        session.workspaceId !== workspaceId ||
        session.status !== "completed" ||
        !template
      ) {
        return err(new ValidationError("Invalid debrief token"));
      }
      if (!session.debriefSubmittedAt && !validCoachingAnswers(template, input.answers)) {
        return err(new ValidationError("Debrief answers do not match the questionnaire"));
      }
      return ok(session);
    };
    const snapshot = (
      session: Extract<Awaited<ReturnType<typeof readSubmission>>, { ok: true }>["value"]
    ) =>
      ok({
        submitted: true as const,
        session: toCoachingSessionDto(session),
        engagement: {
          ...toCoachingEngagementDto(session.engagement, session.engagement.offer),
          latestSummary: null,
        },
      });

    const initial = await readSubmission();
    if (isErr(initial)) {
      return initial;
    }
    const candidate = initial.value;
    if (candidate.debriefSubmittedAt) {
      return snapshot(candidate);
    }
    const now = this.deps.clock.now();
    return this.deps.artifactService.withStagedPdfArtifact(
      {
        tenantId,
        workspaceId,
        title: `Coaching Debrief ${candidate.id}`,
        objectPath: `engagements/${candidate.engagement.id}/sessions/${candidate.id}/debrief`,
        links: [
          { entityType: "COACHING_ENGAGEMENT", entityId: candidate.engagement.id },
          { entityType: "COACHING_SESSION", entityId: candidate.id },
        ],
        bytes: buildSimplePdf([
          `Debrief response for session ${candidate.id}`,
          `Submitted by: ${input.submittedByName ?? "Unknown"}`,
          `Submitted at: ${now.toISOString()}`,
          ...Object.entries(input.answers).map(
            ([key, value]) => `${key}: ${JSON.stringify(value)}`
          ),
        ]),
      },
      (document) =>
        this.deps.uow.withinTransaction(async (tx) => {
          const scope = { tenantId, workspaceId, engagementId: candidate.engagement.id };
          await this.deps.repo.lockInvoiceIssuance(scope, tx);
          await this.deps.repo.lockSession(tenantId, input.sessionId, tx);
          const current = await readSubmission(tx);
          if (isErr(current)) {
            return current;
          }
          const session = current.value;
          if (session.debriefSubmittedAt) {
            return snapshot(session);
          }
          await document.persist(tx);
          await this.deps.privateStorage.set(
            {
              ...coachingSessionStorage(tenantId, workspaceId, session.id, "debrief-answers"),
              value: readableAnswers(
                session.engagement.offer.debriefTemplate?.questions ?? [],
                input.answers
              ),
            },
            tx
          );

          const previousStatus = session.engagement.status;
          session.debriefSubmittedAt = now;
          session.debriefDocumentId = document.documentId;
          session.updatedAt = now;
          const programme = (await this.deps.checkouts.getByEngagement(scope, tx))?.programme;
          session.engagement.status = statusAfterDebrief(
            previousStatus,
            programme,
            programme ? await this.deps.repo.listEngagementSessions(scope, tx) : [],
            session.id
          );
          session.engagement.updatedAt = now;

          await this.deps.repo.updateSession(session, tx);
          await this.deps.repo.updateEngagement(session.engagement, tx);
          await this.deps.repo.createTimelineEntry(
            {
              id: this.deps.idGenerator.newId(),
              tenantId,
              workspaceId,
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
              tenantId,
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
              tenantId,
              eventType: COACHING_EVENTS.DEBRIEF_SUBMITTED,
              correlationId: ctx.correlationId,
              payload: {
                workspaceId,
                engagementId: session.engagement.id,
                sessionId: session.id,
                documentId: document.documentId,
              },
            },
            tx
          );
          return snapshot(session);
        })
    );
  }
}
