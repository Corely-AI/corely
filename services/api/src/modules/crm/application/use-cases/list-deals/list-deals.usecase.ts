import { CrmRecordLinksService } from "../../services/crm-record-links.service";
import { Injectable } from "@nestjs/common";
import {
  BaseUseCase,
  type LoggerPort,
  type Result,
  type UseCaseContext,
  type UseCaseError,
  ValidationError,
  RequireTenant,
  ok,
  err,
} from "@corely/kernel";
import type { ListDealsInput, ListDealsOutput } from "@corely/contracts";
import type { DealRepoPort } from "../../ports/deal-repository.port";
import { toDealDto } from "../../mappers/deal-dto.mapper";

@RequireTenant()
@Injectable()
export class ListDealsUseCase extends BaseUseCase<ListDealsInput, ListDealsOutput> {
  constructor(
    private readonly dealRepo: DealRepoPort,
    logger: LoggerPort,
    private readonly links: CrmRecordLinksService
  ) {
    super({ logger });
  }

  protected validate(input: ListDealsInput): ListDealsInput {
    return input;
  }

  protected async handle(
    input: ListDealsInput,
    ctx: UseCaseContext
  ): Promise<Result<ListDealsOutput, UseCaseError>> {
    const filters = {
      partyId: input.partyId,
      partyIds: input.partyId ? await this.links.groupIds(ctx.tenantId, input.partyId) : undefined,
      stageId: input.stageId,
      pipelineId: input.pipelineId,
      boardOrder: input.boardOrder,
      q: input.q,
      sortBy: input.sortBy,
      sortDirection: input.sortDirection,
      status: input.status,
      ownerUserId: input.ownerUserId,
    };

    const result = await this.dealRepo.list(ctx.tenantId, filters, input.limit, input.cursor);

    return ok({
      items: result.items.map(toDealDto),
      nextCursor: result.nextCursor ?? null,
    });
  }
}
