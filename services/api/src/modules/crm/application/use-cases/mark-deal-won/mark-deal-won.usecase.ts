import { Injectable } from "@nestjs/common";
import { BaseUseCase, NoopLogger, RequireTenant, ok, type UseCaseContext } from "@corely/kernel";
import type { MarkDealWonInput, MarkDealWonOutput } from "@corely/contracts";
import { toDealDto } from "../../mappers/deal-dto.mapper";
import { DealTransitionService } from "../../services/deal-transition.service";

@RequireTenant()
@Injectable()
export class MarkDealWonUseCase extends BaseUseCase<MarkDealWonInput, MarkDealWonOutput> {
  constructor(private readonly transitions: DealTransitionService) {
    super({ logger: new NoopLogger() });
  }

  protected async handle(input: MarkDealWonInput, ctx: UseCaseContext) {
    const deal = await this.transitions.apply(
      input.dealId,
      input.expectedVersion,
      { kind: "won" },
      ctx
    );
    return ok({ deal: toDealDto(deal) });
  }
}
