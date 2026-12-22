import { Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { EditDealCell } from "@corely/contracts";
import {
  AUDIT_PORT,
  OUTBOX_PORT,
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  ConflictError,
  NotFoundError,
  ValidationError,
  parseLocalDate,
  type AuditPort,
  type OutboxPort,
  type TransactionalIdempotencyPort,
  type UseCaseContext,
} from "@corely/kernel";
import { DEAL_REPO_PORT, type DealRepoPort } from "../ports/deal-repository.port";
import { DealPipelineService, isOpenPipelineStage } from "../deal-pipeline.service";
import { toDealDto } from "../mappers/deal-dto.mapper";

@Injectable()
export class DealCellEditService {
  constructor(
    @Inject(DEAL_REPO_PORT) private readonly deals: DealRepoPort,
    private readonly pipelines: DealPipelineService,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(OUTBOX_PORT) private readonly outbox: OutboxPort
  ) {}
  async edit(id: string, input: EditDealCell, ctx: UseCaseContext) {
    const { idempotencyKey, ...fields } = input;
    return this.commands.runTransactional(
      JSON.stringify(["crm.deal-cell", ctx.tenantId, ctx.userId, idempotencyKey]),
      async (tx) => {
        const before = await this.deals.findById(ctx.tenantId, id, tx);
        if (!before) {
          throw new NotFoundError("Deal not found");
        }
        return this.pipelines.withinPipeline(
          ctx.tenantId,
          before.pipelineId,
          async (locked) => {
            const deal = await this.deals.findById(ctx.tenantId, id, locked);
            if (!deal || deal.version !== input.expectedVersion) {
              throw new ConflictError("The deal changed. Reload and retry.");
            }
            const pipeline = await this.pipelines.getById(ctx.tenantId, deal.pipelineId, locked);
            if (
              pipeline.isArchived ||
              deal.status !== "OPEN" ||
              !pipeline.stages.some(
                (stage) => stage.id === deal.stageId && isOpenPipelineStage(stage)
              )
            ) {
              throw new ValidationError("Only open deals in active pipelines can be edited");
            }
            const patch =
              input.field === "expectedCloseDate"
                ? { expectedCloseDate: input.value ? parseLocalDate(input.value) : null }
                : input.field === "title"
                  ? { title: input.value }
                  : input.field === "amountCents"
                    ? { amountCents: input.value }
                    : { probability: input.value };
            deal.updateDeal(patch, new Date());
            await this.deals.update(ctx.tenantId, deal, locked);
            const metadata = { field: input.field, version: deal.version };
            await this.audit.log(
              {
                tenantId: ctx.tenantId,
                userId: ctx.userId ?? "system",
                action: "crm.deal.cell-edited",
                entityType: "deal",
                entityId: id,
                metadata,
              },
              locked
            );
            await this.outbox.enqueue(
              {
                tenantId: ctx.tenantId,
                eventType: "crm.deal.updated",
                payload: { dealId: id, ...metadata },
              },
              locked
            );
            return toDealDto(deal);
          },
          tx
        );
      },
      createHash("sha256")
        .update(JSON.stringify({ id, ...fields }))
        .digest("hex")
    );
  }
}
