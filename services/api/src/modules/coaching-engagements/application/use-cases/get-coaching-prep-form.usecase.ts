import type { PaidCoachingPrepAccess } from "../paid-coaching-prep-access";
import {
  BaseUseCase,
  ValidationError,
  type LoggerPort,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  err,
  ok,
} from "@corely/kernel";
import { type GetCoachingPrepFormInput, type GetCoachingPrepFormOutput } from "@corely/contracts";
import { resolveQuestionnaireTemplate } from "../../domain/coaching-localization";
import { hashCoachingAccessToken } from "../../domain/coaching-tokens";
import { type CoachingEngagementRepositoryPort } from "../ports/coaching-engagement-repository.port";

export class GetCoachingPrepFormUseCase extends BaseUseCase<
  GetCoachingPrepFormInput,
  GetCoachingPrepFormOutput
> {
  constructor(
    private readonly deps: {
      logger: LoggerPort;
      repo: CoachingEngagementRepositoryPort;
      prepAccess: PaidCoachingPrepAccess;
    }
  ) {
    super({ logger: deps.logger });
  }

  protected async handle(
    input: GetCoachingPrepFormInput,
    ctx: UseCaseContext
  ): Promise<Result<GetCoachingPrepFormOutput, UseCaseError>> {
    if (!ctx.tenantId) {
      return err(new ValidationError("tenantId is required"));
    }
    const session = await this.deps.repo.findSessionByPrepTokenHash(
      ctx.tenantId,
      input.sessionId,
      hashCoachingAccessToken(input.token)
    );
    if (!session || session.workspaceId !== ctx.workspaceId) {
      return err(new ValidationError("Prep form not available"));
    }

    const access = await this.deps.prepAccess.resolve(
      {
        tenantId: session.tenantId,
        workspaceId: session.workspaceId,
        engagementId: session.engagementId,
      },
      session
    );
    const template =
      access.kind === "confirmed"
        ? access.config.template
        : access.kind === "legacy"
          ? session.engagement.offer.prepFormTemplate
          : null;
    if (!template) {
      return err(new ValidationError("Prep form not available"));
    }
    return ok({
      questionnaire: resolveQuestionnaireTemplate({
        sessionId: session.id,
        engagementId: session.engagement.id,
        locale: session.engagement.locale,
        template,
      }),
    });
  }
}
