import { createHash } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import type { DealAggregate } from "../../domain/deal.aggregate";
import {
  DEAL_LOSS_POLICY_REJECTED,
  dealLossRejection,
  type DealLossRegistration,
} from "@corely/crm/extensions";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { DealPipelineService, isOpenPipelineStage } from "../deal-pipeline.service";
import { DEAL_REPO_PORT, type DealRepoPort } from "../ports/deal-repository.port";
import { ENROLLMENT_REPO_PORT, type EnrollmentRepoPort } from "../ports/enrollment-repository.port";

export const DEAL_LOSS_POLICIES = "crm/deal-loss-policies";

type DealTransition =
  | { kind: "move"; stageId: string }
  | { kind: "won" }
  | { kind: "lost"; reason: string | null };

@Injectable()
export class DealTransitionService {
  constructor(
    @Inject(DEAL_REPO_PORT) private readonly deals: DealRepoPort,
    @Inject(ENROLLMENT_REPO_PORT) private readonly enrollments: EnrollmentRepoPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort,
    @Inject(DealPipelineService)
    private readonly pipelines: Pick<
      DealPipelineService,
      "withinPipeline" | "getById" | "persistTransition"
    >,
    @Inject(DEAL_LOSS_POLICIES) private readonly policies: readonly DealLossRegistration[]
  ) {}

  async recordReply(
    before: DealAggregate,
    enrollmentId: string | null,
    ctx: UseCaseContext,
    tx: TransactionContext
  ): Promise<void> {
    await this.pipelines.withinPipeline(
      ctx.tenantId,
      before.pipelineId,
      async (transaction) => {
        const deal = await this.deals.findById(ctx.tenantId, before.id, transaction);
        if (!deal || deal.status !== "OPEN") {
          return;
        }

        if (deal.stageId === "lead") {
          const pipeline = await this.pipelines.getById(ctx.tenantId, deal.pipelineId, transaction);
          const destination = pipeline.stages.find(
            (stage) => stage.id === "qualified" && isOpenPipelineStage(stage)
          );
          if (!pipeline.isArchived && destination) {
            const fromStageId = deal.stageId;
            deal.moveToStage(destination.id, this.clock.now());
            await this.pipelines.persistTransition(deal, fromStageId, ctx, transaction);
          }
        }

        const canceled = enrollmentId
          ? await this.enrollments.cancelById(ctx.tenantId, deal.id, enrollmentId, transaction)
          : false;
        if (!canceled) {
          await this.enrollments.cancelPendingByDealContext(ctx.tenantId, deal.id, transaction);
        }
      },
      tx
    );
  }

  async apply(
    dealId: string,
    expectedVersion: number | undefined,
    change: DealTransition,
    ctx: UseCaseContext,
    idempotencyKey?: string
  ) {
    // Pipeline identity is immutable. Reload the deal after taking the same lock used by stage edits.
    const before = await this.deals.findById(ctx.tenantId, dealId, ctx.transaction);
    if (!before) {
      throw new NotFoundError("Deal not found.");
    }
    return this.pipelines.withinPipeline(
      ctx.tenantId,
      before.pipelineId,
      async (tx) => {
        const deal = await this.deals.findById(ctx.tenantId, dealId, tx);
        if (!deal) {
          throw new NotFoundError("Deal not found.");
        }

        const command = createHash("sha256")
          .update(JSON.stringify([ctx.userId, expectedVersion, change, idempotencyKey]))
          .digest("hex");
        const alreadyApplied =
          change.kind === "move"
            ? deal.status === "OPEN" && deal.stageId === change.stageId
            : change.kind === "won"
              ? deal.status === "WON"
              : deal.status === "LOST" && deal.lostReason === change.reason;
        if (
          alreadyApplied &&
          (expectedVersion === undefined ||
            deal.version === expectedVersion ||
            (deal.version === expectedVersion + 1 && deal.lastTransitionCommand === command))
        ) {
          if (change.kind !== "move" && !deal.lastTransitionCommand) {
            await this.enrollments.cancelPendingByDealContext(ctx.tenantId, deal.id, tx);
          }
          return deal;
        }
        if (expectedVersion !== undefined && expectedVersion !== deal.version) {
          throw new ConflictError("The deal changed. Reload and retry.");
        }
        if (deal.status !== "OPEN") {
          throw new ValidationError("This deal is already closed.");
        }

        const pipeline = await this.pipelines.getById(ctx.tenantId, deal.pipelineId, tx);
        if (pipeline.isArchived) {
          throw new ConflictError("This pipeline is archived.");
        }

        const timestamp = this.clock.now();
        const fromStageId = deal.stageId;
        if (change.kind === "move") {
          if (
            !pipeline.stages.some(
              (stage) => stage.id === change.stageId && isOpenPipelineStage(stage)
            )
          ) {
            throw new ValidationError("Choose an open stage in this pipeline.");
          }
          deal.moveToStage(change.stageId, timestamp);
        } else if (change.kind === "won") {
          deal.markWon(timestamp, timestamp);
        } else {
          const rejection = dealLossRejection(this.policies, ctx.tenantId, {
            reason: change.reason,
          });
          if (rejection) {
            throw new ValidationError(rejection, undefined, DEAL_LOSS_POLICY_REJECTED);
          }
          deal.markLost(timestamp, change.reason, timestamp);
        }

        deal.lastTransitionCommand = command;
        await this.pipelines.persistTransition(deal, fromStageId, ctx, tx);
        if (deal.status !== "OPEN") {
          await this.enrollments.cancelPendingByDealContext(ctx.tenantId, deal.id, tx);
        }
        return deal;
      },
      ctx.transaction
    );
  }
}
