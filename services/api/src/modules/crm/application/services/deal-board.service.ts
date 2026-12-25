import { Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { DealTableFilters, ReorderDeal } from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  ConflictError,
  NotFoundError,
  ValidationError,
  type AuditPort,
  type OutboxPort,
  type TransactionalIdempotencyPort,
  type UseCaseContext,
} from "@corely/kernel";
import { DEAL_REPO_PORT, type DealRepoPort } from "../ports/deal-repository.port";
import { DealPipelineService, isOpenPipelineStage } from "../deal-pipeline.service";
import { DealTransitionService } from "./deal-transition.service";
import { toDealDto } from "../mappers/deal-dto.mapper";

@Injectable()
export class DealBoardService {
  constructor(
    @Inject(DEAL_REPO_PORT) private readonly deals: DealRepoPort,
    private readonly pipelines: DealPipelineService,
    private readonly transitions: DealTransitionService,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort
  ) {}
  async totals(pipelineId: string, filters: DealTableFilters, ctx: UseCaseContext) {
    await this.pipelines.getById(ctx.tenantId, pipelineId);
    const totals = await this.deals.boardTotals(ctx.tenantId, pipelineId, filters);
    return Object.values(filters).some(Boolean) ? { ...totals, filtered: true as const } : totals;
  }
  async ownerTotals(pipelineId: string, filters: DealTableFilters, ctx: UseCaseContext) {
    await this.pipelines.getById(ctx.tenantId, pipelineId);
    const totals = await this.deals.boardOwnerTotals(ctx.tenantId, pipelineId, filters);
    return Object.values(filters).some(Boolean) ? { ...totals, filtered: true as const } : totals;
  }
  async reorder(dealId: string, input: ReorderDeal, ctx: UseCaseContext) {
    const { idempotencyKey, ...fields } = input;
    return this.commands.runTransactional(
      JSON.stringify(["crm.board.reorder", ctx.tenantId, ctx.userId, idempotencyKey]),
      async (tx) => {
        const before = await this.deals.findById(ctx.tenantId, dealId, tx);
        if (!before) {
          throw new NotFoundError("Deal not found");
        }
        return this.pipelines.withinPipeline(
          ctx.tenantId,
          before.pipelineId,
          async (locked) => {
            const current = await this.deals.findById(ctx.tenantId, dealId, locked);
            if (!current || current.version !== input.expectedVersion) {
              throw new ConflictError("The deal changed. Reload and retry.");
            }
            const pipeline = await this.pipelines.getById(ctx.tenantId, current.pipelineId, locked);
            if (
              pipeline.isArchived ||
              !pipeline.stages.some(
                (stage) => stage.id === input.stageId && isOpenPipelineStage(stage)
              )
            ) {
              throw new ValidationError("Choose an open stage in an active pipeline.");
            }
            const deal = await this.transitions.apply(
              dealId,
              input.expectedVersion,
              { kind: "move", stageId: input.stageId },
              { ...ctx, transaction: locked }
            );
            if (current.stageId === input.stageId) {
              await this.deals.update(ctx.tenantId, deal, locked);
            }
            await this.deals.reorder(
              ctx.tenantId,
              dealId,
              deal.pipelineId,
              input.stageId,
              input,
              locked
            );
            const payload = {
              dealId,
              pipelineId: deal.pipelineId,
              ...fields,
              version: deal.version,
            };
            await this.audit.log(
              {
                tenantId: ctx.tenantId,
                userId: ctx.userId ?? "system",
                action: "crm.deal.reordered",
                entityType: "deal",
                entityId: dealId,
                metadata: payload,
              },
              locked
            );
            await this.outbox.enqueue(
              {
                tenantId: ctx.tenantId,
                eventType: "crm.deal.reordered",
                payload,
              },
              locked
            );
            return toDealDto(deal);
          },
          tx
        );
      },
      createHash("sha256")
        .update(JSON.stringify({ dealId, ...fields }))
        .digest("hex")
    );
  }
}
