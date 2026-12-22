import { Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import {
  CRM_PIPELINE_CONFLICT_CODES,
  DEFAULT_DEAL_PIPELINE_ID,
  DEFAULT_PIPELINE_STAGES,
  type CreateDealPipeline,
  type DealPipeline,
  type PipelineConfig,
  type PipelineStage,
  type UpdateDealPipeline,
} from "@corely/contracts";
import {
  AUDIT_PORT,
  ConflictError,
  NotFoundError,
  OUTBOX_PORT,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  UNIT_OF_WORK,
  ValidationError,
  type AuditPort,
  type OutboxPort,
  type TransactionContext,
  type TransactionalIdempotencyPort,
  type UnitOfWorkPort,
  type UseCaseContext,
} from "@corely/kernel";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../shared/ports/clock.port";
import { ID_GENERATOR_TOKEN, type IdGeneratorPort } from "../../../shared/ports/id-generator.port";
import { DEAL_REPO_PORT, type DealRepoPort } from "./ports/deal-repository.port";
import type { DealAggregate } from "../domain/deal.aggregate";

export const isOpenPipelineStage = (stage: PipelineStage) =>
  !stage.isClosedStage && !stage.isRetired;

const MAX_RETIREMENT_DEALS = 1_000;

const buildStages = (
  editable: CreateDealPipeline["stages"],
  previous: PipelineStage[]
): PipelineStage[] => {
  const submitted = new Set(editable.map(({ id }) => id));
  const history = previous.filter((stage) => stage.isClosedStage || !submitted.has(stage.id));
  if (history.some((stage) => stage.isClosedStage && submitted.has(stage.id))) {
    throw new ValidationError("Closed stage IDs cannot be used for open stages.");
  }
  return [
    ...editable.map((stage, orderIndex) => ({ ...stage, orderIndex, isClosedStage: false })),
    ...history.map((stage, index) => ({
      ...stage,
      orderIndex: editable.length + index,
      ...(stage.isClosedStage ? {} : { isRetired: true }),
    })),
  ];
};

@Injectable()
export class DealPipelineService {
  constructor(
    @Inject(DEAL_REPO_PORT) private readonly deals: DealRepoPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort,
    @Inject(ID_GENERATOR_TOKEN) private readonly ids: IdGeneratorPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort
  ) {}

  async get(tenantId: string, tx?: TransactionContext): Promise<PipelineConfig> {
    const { stages } = await this.getById(tenantId, DEFAULT_DEAL_PIPELINE_ID, tx);
    return { stages: stages.filter((stage) => !stage.isRetired) };
  }

  async list(tenantId: string): Promise<{ items: DealPipeline[] }> {
    const stored = await this.deals.listPipelines(tenantId);
    const fallback =
      stored.find((pipeline) => pipeline.id === DEFAULT_DEAL_PIPELINE_ID) ??
      (await this.getDefault(tenantId));
    return {
      items: [fallback, ...stored.filter((pipeline) => pipeline.id !== DEFAULT_DEAL_PIPELINE_ID)],
    };
  }

  async getById(
    tenantId: string,
    pipelineId: string,
    tx?: TransactionContext
  ): Promise<DealPipeline> {
    const named = await this.deals.findNamedPipeline(tenantId, pipelineId, tx);
    if (named) {
      return named;
    }
    if (pipelineId !== DEFAULT_DEAL_PIPELINE_ID) {
      throw new NotFoundError("Pipeline not found.");
    }
    return this.getDefault(tenantId, tx);
  }

  async lockForWrite(tenantId: string, pipelineId: string, tx: TransactionContext): Promise<void> {
    await this.deals.lockPipeline(tenantId, pipelineId, tx);
  }

  async withinPipeline<T>(
    tenantId: string,
    pipelineId: string,
    operation: (tx: TransactionContext) => Promise<T>,
    tx?: TransactionContext
  ): Promise<T> {
    const locked = async (transaction: TransactionContext) => {
      await this.lockForWrite(tenantId, pipelineId, transaction);
      return operation(transaction);
    };
    return tx ? locked(tx) : this.uow.withinTransaction(locked);
  }

  async create(input: CreateDealPipeline, ctx: UseCaseContext): Promise<DealPipeline> {
    const { idempotencyKey, ...fields } = input;
    const hash = createHash("sha256").update(JSON.stringify(fields)).digest("hex");
    return this.commands.runTransactional(
      JSON.stringify(["crm.pipeline.create", ctx.tenantId, ctx.userId, idempotencyKey]),
      async (tx) => {
        const pipeline: DealPipeline = {
          id: this.ids.newId(),
          name: fields.name,
          description: fields.description || null,
          version: 1,
          isArchived: false,
          stages: buildStages(
            fields.stages,
            DEFAULT_PIPELINE_STAGES.filter((stage) => stage.isClosedStage)
          ),
        };
        await this.deals.putPipeline(ctx.tenantId, pipeline, tx);
        await this.recordPipelineChange("crm.pipeline.created", pipeline, ctx, tx);
        return pipeline;
      },
      hash
    );
  }

  async update(id: string, input: UpdateDealPipeline, ctx: UseCaseContext): Promise<DealPipeline> {
    return this.withinPipeline(ctx.tenantId, id, async (tx) => {
      const current = await this.getById(ctx.tenantId, id, tx);
      if (current.version !== input.expectedVersion) {
        throw new ConflictError(
          "The pipeline changed. Reload and retry.",
          undefined,
          CRM_PIPELINE_CONFLICT_CODES.version
        );
      }
      const isArchived = input.isArchived ?? current.isArchived;
      if (id === DEFAULT_DEAL_PIPELINE_ID && isArchived) {
        throw new ValidationError("The default pipeline must stay active.");
      }

      const stages = buildStages(input.stages, current.stages);
      const activeIds = new Set(stages.filter(isOpenPipelineStage).map(({ id }) => id));
      const retired = current.stages
        .filter(isOpenPipelineStage)
        .map(({ id }) => id)
        .filter((id) => !activeIds.has(id));
      if (
        isArchived &&
        (await this.deals.findOpenPipelineDeals(ctx.tenantId, id, null, 1, tx)).length
      ) {
        throw new ConflictError(
          "Close the open deals before archiving this pipeline.",
          undefined,
          CRM_PIPELINE_CONFLICT_CODES.openDeals
        );
      }
      if (retired.length) {
        await this.retireStages(id, retired, activeIds, input.destinationStageId, ctx, tx);
      }

      const pipeline: DealPipeline = {
        id,
        stages,
        isArchived,
        name: input.name,
        description: input.description ?? null,
        version: current.version + 1,
      };
      await this.deals.putPipeline(ctx.tenantId, pipeline, tx);
      await this.recordPipelineChange("crm.pipeline.updated", pipeline, ctx, tx);
      return pipeline;
    });
  }

  async persistTransition(
    deal: DealAggregate,
    fromStageId: string,
    ctx: UseCaseContext,
    tx: TransactionContext
  ) {
    await this.deals.update(ctx.tenantId, deal, tx);
    if (deal.stageId !== fromStageId) {
      await this.deals.reorder(
        ctx.tenantId,
        deal.id,
        deal.pipelineId,
        deal.stageId,
        { beforeDealId: null },
        tx
      );
    }
    await this.deals.recordStageTransition(
      {
        tenantId: ctx.tenantId,
        dealId: deal.id,
        fromStageId,
        toStageId: deal.stageId,
        transitionedByUserId: ctx.userId ?? null,
        transitionedAt: deal.updatedAt,
      },
      tx
    );
    const payload = {
      dealId: deal.id,
      pipelineId: deal.pipelineId,
      fromStageId,
      stageId: deal.stageId,
      status: deal.status,
      version: deal.version,
      workspaceId: ctx.workspaceId,
      occurredAt: deal.updatedAt.toISOString(),
    };
    const eventType =
      deal.status === "OPEN"
        ? "crm.deal.stage.changed"
        : deal.status === "WON"
          ? "crm.deal.won"
          : "crm.deal.lost";
    await this.audit.log(
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId ?? "system",
        action: eventType,
        entityType: "deal",
        entityId: deal.id,
        metadata: payload,
      },
      tx
    );
    await this.outbox.enqueue(
      {
        eventType,
        tenantId: ctx.tenantId,
        correlationId: ctx.correlationId,
        payload,
      },
      tx
    );
  }

  private async getDefault(tenantId: string, tx?: TransactionContext): Promise<DealPipeline> {
    const saved = await this.deals.findPipeline(tenantId, tx);
    const configuredStages = saved?.stages.length ? saved.stages : undefined;
    const stages = new Map(
      (configuredStages ?? DEFAULT_PIPELINE_STAGES).map((stage) => [stage.id, stage])
    );
    for (const outcome of DEFAULT_PIPELINE_STAGES.filter((stage) => stage.isClosedStage)) {
      stages.set(outcome.id, { ...(stages.get(outcome.id) ?? outcome), isClosedStage: true });
    }
    return {
      id: DEFAULT_DEAL_PIPELINE_ID,
      name: "Default pipeline",
      description: null,
      version: 0,
      isArchived: false,
      ...(configuredStages ? {} : { usesDefaultStages: true }),
      stages: [...stages.values()].sort((a, b) => a.orderIndex - b.orderIndex),
    };
  }

  private async retireStages(
    id: string,
    retired: string[],
    activeIds: Set<string>,
    destination: string | undefined,
    ctx: UseCaseContext,
    tx: TransactionContext
  ) {
    const deals = await this.deals.findOpenPipelineDeals(
      ctx.tenantId,
      id,
      retired,
      destination ? MAX_RETIREMENT_DEALS + 1 : 1,
      tx
    );
    if (!deals.length) {
      return;
    }
    if (!destination || !activeIds.has(destination)) {
      throw new ConflictError(
        "Choose an open destination stage for the affected deals.",
        undefined,
        CRM_PIPELINE_CONFLICT_CODES.destinationRequired
      );
    }
    if (deals.length > MAX_RETIREMENT_DEALS) {
      throw new ConflictError(
        `Move deals out of the retiring stages first. At most ${MAX_RETIREMENT_DEALS} can be relocated at once.`
      );
    }
    await this.deals.relocateOpenDeals(
      ctx.tenantId,
      deals,
      destination,
      this.clock.now(),
      ctx.userId,
      ctx.correlationId,
      tx
    );
  }

  private async recordPipelineChange(
    eventType: string,
    pipeline: DealPipeline,
    ctx: UseCaseContext,
    tx: TransactionContext
  ) {
    const payload = {
      pipelineId: pipeline.id,
      version: pipeline.version,
      isArchived: pipeline.isArchived,
    };
    await this.audit.log(
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId ?? "system",
        action: eventType,
        entityType: "dealPipeline",
        entityId: pipeline.id,
        metadata: payload,
      },
      tx
    );
    await this.outbox.enqueue(
      {
        eventType,
        tenantId: ctx.tenantId,
        correlationId: ctx.correlationId,
        payload,
      },
      tx
    );
  }
}
