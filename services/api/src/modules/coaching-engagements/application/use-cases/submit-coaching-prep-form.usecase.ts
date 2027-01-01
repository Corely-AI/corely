import type { ExtKvPort } from "@corely/data";
import { coachingSessionStorage } from "../coaching-session-private-storage";
import { readableAnswers } from "../../domain/readable-answers";
import { coachingSessionTimes } from "../coaching-session-times";
import type { PaidCoachingPrepAccess } from "../paid-coaching-prep-access";
import { areCoachingAnswersValid } from "../../domain/prep-answers";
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
  type SubmitCoachingPrepFormInput,
  type SubmitCoachingPrepFormOutput,
  COACHING_EVENTS,
} from "@corely/contracts";
import { buildSimplePdf } from "../../domain/simple-pdf";
import { hashCoachingAccessToken } from "../../domain/coaching-tokens";
import { resolveGatedStatus } from "../../domain/coaching-state.machine";
import { type CoachingArtifactService } from "../../infrastructure/documents/coaching-artifact.service";
import { toCoachingSessionDto } from "../mappers/coaching-dto.mapper";
import { type CoachingEngagementRepositoryPort } from "../ports/coaching-engagement-repository.port";

export class SubmitCoachingPrepFormUseCase extends BaseUseCase<
  SubmitCoachingPrepFormInput,
  SubmitCoachingPrepFormOutput
> {
  constructor(
    private readonly deps: {
      logger: LoggerPort;
      repo: CoachingEngagementRepositoryPort & {
        lockSession(tenantId: string, sessionId: string, tx: TransactionContext): Promise<void>;
      };
      prepAccess: PaidCoachingPrepAccess;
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
    input: SubmitCoachingPrepFormInput,
    ctx: UseCaseContext
  ): Promise<Result<SubmitCoachingPrepFormOutput, UseCaseError>> {
    if (!ctx.tenantId || !ctx.workspaceId) {
      return err(new ValidationError("tenantId and workspaceId are required"));
    }
    const { tenantId, workspaceId } = ctx;
    const tokenHash = hashCoachingAccessToken(input.token);
    const receivedAt = this.deps.clock.now();
    const readSubmission = async (tx?: TransactionContext) => {
      const session = await this.deps.repo.findSessionByPrepTokenHash(
        tenantId,
        input.sessionId,
        tokenHash,
        tx
      );
      if (!session || session.workspaceId !== workspaceId) {
        return err(new ValidationError("Invalid prep form token"));
      }
      const access = await this.deps.prepAccess.resolve(
        { tenantId, workspaceId, engagementId: session.engagementId },
        session,
        tx
      );
      if (
        access.kind === "unavailable" ||
        (access.kind === "legacy" && !session.engagement.offer.prepFormTemplate)
      ) {
        return err(new ValidationError("Prep form not available"));
      }
      const now = this.deps.clock.now();
      if (
        !(session.prepSubmittedAt && session.prepDocumentId) &&
        access.kind === "confirmed" &&
        (session.status !== "scheduled" ||
          now >=
            coachingSessionTimes(session, access.appointment.hold, access.appointment.booking)
              .startAt ||
          !areCoachingAnswersValid(access.config.template.questions, input.answers))
      ) {
        return err(new ValidationError("Check the answers and submit before the session starts."));
      }
      const template =
        access.kind === "confirmed"
          ? access.config.template
          : session.engagement.offer.prepFormTemplate;
      return ok({ session, now, questions: template?.questions ?? [] });
    };
    const initial = await readSubmission();
    if (isErr(initial)) {
      return initial;
    }
    const candidate = initial.value.session;
    if (candidate.prepSubmittedAt && candidate.prepDocumentId) {
      return ok({ submitted: true as const, session: toCoachingSessionDto(candidate) });
    }
    return this.deps.artifactService.withStagedPdfArtifact(
      {
        tenantId,
        workspaceId,
        title: `Coaching Prep Response ${candidate.id}`,
        objectPath: `engagements/${candidate.engagement.id}/sessions/${candidate.id}/prep`,
        links: [
          { entityType: "COACHING_ENGAGEMENT", entityId: candidate.engagement.id },
          { entityType: "COACHING_SESSION", entityId: candidate.id },
          { entityType: "PARTY", entityId: candidate.engagement.clientPartyId },
        ],
        bytes: buildSimplePdf([
          `Prep response for session ${candidate.id}`,
          `Submitted by: ${input.submittedByName ?? "Unknown"}`,
          `Submitted at: ${receivedAt.toISOString()}`,
          ...Object.entries(input.answers).map(
            ([key, value]) => `${key}: ${JSON.stringify(value)}`
          ),
        ]),
      },
      (document) =>
        this.deps.uow.withinTransaction(async (tx) => {
          await this.deps.prepAccess.lock(
            { tenantId, workspaceId, engagementId: candidate.engagementId },
            tx
          );
          await this.deps.repo.lockSession(tenantId, input.sessionId, tx);
          const current = await readSubmission(tx);
          if (isErr(current)) {
            return current;
          }
          const { session, now, questions } = current.value;
          if (session.prepSubmittedAt && session.prepDocumentId) {
            return ok({ submitted: true as const, session: toCoachingSessionDto(session) });
          }
          await document.persist(tx);
          await this.deps.privateStorage.set(
            {
              ...coachingSessionStorage(tenantId, workspaceId, session.id, "preparation-answers"),
              value: readableAnswers(questions, input.answers),
            },
            tx
          );

          const previousStatus = session.engagement.status;
          session.prepSubmittedAt = now;
          session.prepDocumentId = document.documentId;
          session.updatedAt = now;
          session.engagement.status = resolveGatedStatus(session.engagement.offer, {
            paymentStatus: session.engagement.paymentStatus,
            contractStatus: session.engagement.contractStatus,
            prepRequired: true,
            prepSubmitted: true,
          });
          session.engagement.updatedAt = now;

          await this.deps.repo.updateSession(session, tx);
          await this.deps.repo.updateEngagement(session.engagement, tx);
          await this.deps.repo.createTimelineEntry(
            {
              id: this.deps.idGenerator.newId(),
              tenantId,
              workspaceId,
              engagementId: session.engagement.id,
              eventType: COACHING_EVENTS.PREP_FORM_SUBMITTED,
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
              action: "coaching.prep.submitted",
              entityType: "CoachingSession",
              entityId: session.id,
              metadata: { documentId: document.documentId },
            },
            tx
          );
          await this.deps.outbox.enqueue(
            {
              tenantId,
              eventType: COACHING_EVENTS.PREP_FORM_SUBMITTED,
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
          return ok({ submitted: true as const, session: toCoachingSessionDto(session) });
        })
    );
  }
}
