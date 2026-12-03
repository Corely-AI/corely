import { Injectable } from "@nestjs/common";
import {
  BaseUseCase,
  type ClockPort,
  type LoggerPort,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  ValidationError,
  ConflictError,
  NotFoundError,
  RequireTenant,
  ok,
  err,
} from "@corely/kernel";
import type { MoveDealStageInput, MoveDealStageOutput } from "@corely/contracts";
import type { DealPipelineService } from "../../deal-pipeline.service";
import type { DealRepoPort } from "../../ports/deal-repository.port";
import { toDealDto } from "../../mappers/deal-dto.mapper";

@RequireTenant()
@Injectable()
export class MoveDealStageUseCase extends BaseUseCase<MoveDealStageInput, MoveDealStageOutput> {
  constructor(
    private readonly dealRepo: DealRepoPort,
    private readonly clock: ClockPort,
    logger: LoggerPort,
    private readonly pipeline: DealPipelineService
  ) {
    super({ logger });
  }

  protected validate(input: MoveDealStageInput): MoveDealStageInput {
    if (!input.dealId) {
      throw new ValidationError("dealId is required");
    }
    return input;
  }

  protected async handle(
    input: MoveDealStageInput,
    ctx: UseCaseContext
  ): Promise<Result<MoveDealStageOutput, UseCaseError>> {
    const txArgs = ctx.transaction ? ([ctx.transaction] as const) : ([] as const);
    const deal = await this.dealRepo.findById(ctx.tenantId, input.dealId, ...txArgs);
    if (!deal) {
      return err(new NotFoundError(`Deal ${input.dealId} not found`));
    }
    if (deal.status !== "OPEN") {
      return err(new ValidationError("Cannot move a closed deal"));
    }
    if (deal.stageId === input.newStageId) {
      return ok({ deal: toDealDto(deal) });
    }
    const { stages } = await this.pipeline.get(ctx.tenantId, ...txArgs);
    if (!stages.some((stage) => stage.id === input.newStageId && !stage.isClosedStage)) {
      return err(new ValidationError("Choose an open stage or record the deal outcome"));
    }

    const fromStageId = deal.stageId;
    const now = this.clock.now();
    deal.moveToStage(input.newStageId, now);
    const updated = await this.dealRepo.applyOpenStageTransition(
      {
        tenantId: ctx.tenantId,
        dealId: deal.id,
        fromStageId,
        toStageId: deal.stageId,
        transitionedByUserId: ctx.userId ?? null,
        transitionedAt: now,
      },
      ...txArgs
    );
    if (updated) {
      return ok({ deal: toDealDto(updated) });
    }
    const latest = await this.dealRepo.findById(ctx.tenantId, input.dealId, ...txArgs);
    if (latest?.status === "OPEN" && latest.stageId === input.newStageId) {
      return ok({ deal: toDealDto(latest) });
    }
    return err(new ConflictError("The deal changed while moving the stage. Reload and retry."));
  }
}
