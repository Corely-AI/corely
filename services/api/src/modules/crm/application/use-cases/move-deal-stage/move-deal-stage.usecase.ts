import { createHash } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  BaseUseCase,
  NoopLogger,
  RequireTenant,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  ok,
  type TransactionalIdempotencyPort,
  type UseCaseContext,
} from "@corely/kernel";
import type { MoveDealStageInput, MoveDealStageOutput } from "@corely/contracts";
import { toDealDto } from "../../mappers/deal-dto.mapper";
import { DealTransitionService } from "../../services/deal-transition.service";

@RequireTenant()
@Injectable()
export class MoveDealStageUseCase extends BaseUseCase<MoveDealStageInput, MoveDealStageOutput> {
  constructor(
    private readonly transitions: DealTransitionService,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT)
    private readonly commands: TransactionalIdempotencyPort
  ) {
    super({ logger: new NoopLogger() });
  }

  protected async handle(input: MoveDealStageInput, ctx: UseCaseContext) {
    const { idempotencyKey, dealId, newStageId, expectedVersion } = input;
    if (idempotencyKey && !ctx.transaction) {
      const key = JSON.stringify(["crm.deal.move-stage", ctx.tenantId, ctx.userId, idempotencyKey]);
      const requestHash = createHash("sha256")
        .update(JSON.stringify([dealId, newStageId, expectedVersion]))
        .digest("hex");
      return ok(
        await this.commands.runTransactional(
          key,
          (transaction) => this.move(input, { ...ctx, transaction }),
          requestHash
        )
      );
    }
    return ok(await this.move(input, ctx));
  }

  private async move(input: MoveDealStageInput, ctx: UseCaseContext): Promise<MoveDealStageOutput> {
    const deal = await this.transitions.apply(
      input.dealId,
      input.expectedVersion,
      { kind: "move", stageId: input.newStageId },
      ctx,
      input.idempotencyKey
    );
    return { deal: toDealDto(deal) };
  }
}
