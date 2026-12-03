import { Injectable } from "@nestjs/common";
import { BaseUseCase, NoopLogger, RequireTenant, ok, type UseCaseContext } from "@corely/kernel";
import type { MoveDealStageInput, MoveDealStageOutput } from "@corely/contracts";
import { toDealDto } from "../../mappers/deal-dto.mapper";
import { DealTransitionService } from "../../services/deal-transition.service";

@RequireTenant()
@Injectable()
export class MoveDealStageUseCase extends BaseUseCase<MoveDealStageInput, MoveDealStageOutput> {
  constructor(private readonly transitions: DealTransitionService) {
    super({ logger: new NoopLogger() });
  }

  protected async handle(input: MoveDealStageInput, ctx: UseCaseContext) {
    const deal = await this.transitions.apply(
      input.dealId,
      input.expectedVersion,
      { kind: "move", stageId: input.newStageId },
      ctx,
      input.idempotencyKey
    );
    return ok({ deal: toDealDto(deal) });
  }
}
