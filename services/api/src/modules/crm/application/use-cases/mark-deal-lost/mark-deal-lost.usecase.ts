import { Injectable } from "@nestjs/common";
import { BaseUseCase, NoopLogger, RequireTenant, ok, type UseCaseContext } from "@corely/kernel";
import type { MarkDealLostInput, MarkDealLostOutput } from "@corely/contracts";
import { toDealDto } from "../../mappers/deal-dto.mapper";
import { DealTransitionService } from "../../services/deal-transition.service";

@RequireTenant()
@Injectable()
export class MarkDealLostUseCase extends BaseUseCase<MarkDealLostInput, MarkDealLostOutput> {
  constructor(private readonly transitions: DealTransitionService) {
    super({ logger: new NoopLogger() });
  }

  protected async handle(input: MarkDealLostInput, ctx: UseCaseContext) {
    const deal = await this.transitions.apply(
      input.dealId,
      input.expectedVersion,
      { kind: "lost", reason: input.reason ?? null },
      ctx
    );
    return ok({ deal: toDealDto(deal) });
  }
}
