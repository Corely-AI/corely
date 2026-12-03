import { Injectable } from "@nestjs/common";
import {
  BaseUseCase,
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
import type { DealPipelineService } from "../../deal-pipeline.service";
import type { DealRepoPort } from "../../ports/deal-repository.port";
import { DealAggregate } from "../../../domain/deal.aggregate";
import { toDealDto } from "../../mappers/deal-dto.mapper";

type CreateDealCommand = CreateDealInput & { companyId?: string };

@RequireTenant()
@Injectable()
export class CreateDealUseCase extends BaseUseCase<CreateDealCommand, CreateDealOutput> {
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

  protected validate(input: CreateDealCommand): CreateDealCommand {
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
    input: CreateDealCommand,
    ctx: UseCaseContext
  ): Promise<Result<CreateDealOutput, UseCaseError>> {
    if (input.idempotencyKey && !ctx.transaction) {
      const key = JSON.stringify([
        "crm.deal.create",
        ctx.tenantId,
        ctx.userId,
        input.idempotencyKey,
      ]);
      return this.commands.runTransactional(key, async (transaction) => {
        const result = await this.handle(input, { ...ctx, transaction });
        if (isErr(result)) {
          throw result.error;
        }
        return result;
      });
    }

    if (!(await this.parties.identityExists(ctx.tenantId, input.partyId, ctx.transaction))) {
      return err(new NotFoundError("Customer or contact not found"));
    }
    if (input.companyId) {
      const company = await this.parties.getSalesIdentity(
        ctx.tenantId,
        input.companyId,
        ctx.transaction
      );
      if (!company) {
        return err(new NotFoundError("Company not found"));
      }
      if (company.kind !== "ORGANIZATION") {
        return err(new ValidationError("Select an organization for the company"));
      }
    }
    const { stages } = await this.pipeline.get(ctx.tenantId, ctx.transaction);
    const stage = stages.find(
      (stage) => !stage.isClosedStage && (!input.stageId || stage.id === input.stageId)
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
      amountCents: input.amountCents,
      currency: input.currency,
      expectedCloseDate: input.expectedCloseDate ? parseLocalDate(input.expectedCloseDate) : null,
      probability: input.probability,
      ownerUserId: input.ownerUserId ?? ctx.userId ?? null,
      notes: input.notes,
      tags: input.tags,
      createdAt: now,
    });

    await this.dealRepo.create(ctx.tenantId, deal, ctx.transaction);

    return ok({ deal: toDealDto(deal) });
  }
}
