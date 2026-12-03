import { Injectable } from "@nestjs/common";
import { DEFAULT_DEAL_PIPELINE_ID } from "@corely/contracts";
import {
  BaseUseCase,
  ConflictError,
  type ClockPort,
  type IdGeneratorPort,
  type LoggerPort,
  type Result,
  type TransactionalIdempotencyPort,
  type UseCaseContext,
  type UseCaseError,
  RequireTenant,
  ValidationError,
  NotFoundError,
  parseLocalDate,
  ok,
  isErr,
  err,
} from "@corely/kernel";
import type { CreateDealInput, CreateDealOutput } from "@corely/contracts";
import type { PartyQueryPort } from "../../../../party/public";
import { isOpenPipelineStage, type DealPipelineService } from "../../deal-pipeline.service";
import type { DealRepoPort } from "../../ports/deal-repository.port";
import { DealAggregate } from "../../../domain/deal.aggregate";
import { toDealDto } from "../../mappers/deal-dto.mapper";

@RequireTenant()
@Injectable()
export class CreateDealUseCase extends BaseUseCase<CreateDealInput, CreateDealOutput> {
  constructor(
    private readonly dealRepo: DealRepoPort,
    private readonly clock: ClockPort,
    private readonly idGenerator: IdGeneratorPort,
    logger: LoggerPort,
    private readonly parties: PartyQueryPort,
    private readonly commands: TransactionalIdempotencyPort,
    private readonly pipeline: DealPipelineService
  ) {
    super({ logger });
  }

  protected validate(input: CreateDealInput): CreateDealInput {
    if (!input.title.trim()) {
      throw new ValidationError("Deal title is required");
    }
    if (!input.partyId) {
      throw new ValidationError("partyId is required");
    }
    if (input.probability !== undefined && input.probability !== null) {
      if (input.probability < 0 || input.probability > 100) {
        throw new ValidationError("Probability must be between 0 and 100");
      }
    }
    return input;
  }

  protected async handle(
    input: CreateDealInput,
    ctx: UseCaseContext
  ): Promise<Result<CreateDealOutput, UseCaseError>> {
    const pipelineId = input.pipelineId ?? DEFAULT_DEAL_PIPELINE_ID;
    if (input.idempotencyKey && !ctx.transaction) {
      const key = JSON.stringify([
        "crm.deal.create",
        ctx.tenantId,
        ctx.userId,
        input.idempotencyKey,
      ]);
      const replay = await this.commands.runTransactional(key, async (transaction) => {
        const result = await this.handle(input, { ...ctx, transaction });
        if (isErr(result)) {
          throw result.error;
        }
        return result;
      });
      if (
        !isErr(replay) &&
        (replay.value.deal.pipelineId ?? DEFAULT_DEAL_PIPELINE_ID) !== pipelineId
      ) {
        return err(
          new ConflictError(
            "This request key has already been used for a deal in another pipeline."
          )
        );
      }
      return replay;
    }

    return this.pipeline.withinPipeline(
      ctx.tenantId,
      pipelineId,
      async (transaction) => {
        if (!(await this.parties.identityExists(ctx.tenantId, input.partyId, transaction))) {
          return err(new NotFoundError("Customer or contact not found"));
        }
        if (input.companyId) {
          const company = await this.parties.getSalesIdentity(
            ctx.tenantId,
            input.companyId,
            transaction
          );
          if (!company) {
            return err(new NotFoundError("Company not found"));
          }
          if (company.kind !== "ORGANIZATION") {
            return err(new ValidationError("Select an organization for the company"));
          }
        }
        const pipeline = await this.pipeline.getById(ctx.tenantId, pipelineId, transaction);
        if (pipeline.isArchived) {
          return err(new ValidationError("This pipeline is archived."));
        }
        const stage = pipeline.stages.find(
          (stage) => isOpenPipelineStage(stage) && (!input.stageId || stage.id === input.stageId)
        );
        if (!stage) {
          return err(new ValidationError("Choose an open stage in the sales pipeline"));
        }

        const now = this.clock.now();
        const deal = DealAggregate.createDeal({
          id: this.idGenerator.newId(),
          tenantId: ctx.tenantId,
          title: input.title,
          partyId: input.partyId,
          companyId: input.companyId,
          stageId: stage.id,
          pipelineId,
          amountCents: input.amountCents,
          currency: input.currency,
          expectedCloseDate: input.expectedCloseDate
            ? parseLocalDate(input.expectedCloseDate)
            : null,
          probability: input.probability ?? stage.probability,
          ownerUserId: input.ownerUserId ?? ctx.userId ?? null,
          notes: input.notes,
          tags: input.tags,
          createdAt: now,
        });

        await this.dealRepo.create(ctx.tenantId, deal, transaction);
        return ok({ deal: toDealDto(deal) });
      },
      ctx.transaction
    );
  }
}
