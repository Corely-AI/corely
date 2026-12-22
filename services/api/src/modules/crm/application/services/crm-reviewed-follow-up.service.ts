import { Inject, Injectable } from "@nestjs/common";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { EnvService } from "@corely/config";
import {
  CrmFollowUpSelectionSchema,
  CrmFollowUpProposalSchema,
  CrmFollowUpResultSchema,
  type CrmFollowUpProposal,
} from "@corely/contracts";
import {
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  isErr,
  type TransactionalIdempotencyPort,
  type UseCaseContext,
  type TransactionContext,
} from "@corely/kernel";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import { stableDigest } from "../../../../shared/utils/stable-digest";
import { CRM_REPORT_QUERY_PORT, type CrmReportQueryPort } from "../ports/crm-report-query.port";
import { CrmApplication } from "../crm.application";
import { DealPipelineService } from "../deal-pipeline.service";
import { CrmJobAccessService, type CrmJobActor } from "./crm-job-access.service";
import { CrmAiFeatureGateService } from "./crm-ai-feature-gate.service";
export const CRM_BOARD_GUIDANCE_RUN_ID = "board-guidance";

@Injectable()
export class CrmReviewedFollowUpService {
  constructor(
    private readonly access: CrmJobAccessService,
    private readonly app: CrmApplication,
    private readonly pipelines: DealPipelineService,
    private readonly ai: CrmAiFeatureGateService,
    private readonly env: EnvService,
    @Inject(CRM_REPORT_QUERY_PORT) private readonly queries: CrmReportQueryPort,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT) private readonly commands: TransactionalIdempotencyPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {}
  private actor(ctx: UseCaseContext, tx?: TransactionContext) {
    return this.access.assert(
      ctx,
      ["crm.deals.read", "crm.activities.read", "crm.activities.manage"],
      tx
    );
  }
  private async assertBoardAi(actor: CrmJobActor, runId: string) {
    if (runId === CRM_BOARD_GUIDANCE_RUN_ID) {
      await this.ai.assertEnabled(actor.tenantId, actor.workspaceId);
    }
  }
  async assertAi(ctx: UseCaseContext) {
    const actor = await this.access.assert(ctx, ["crm.deals.read", "crm.activities.read"]);
    await this.ai.assertEnabled(actor.tenantId, actor.workspaceId);
  }
  private sign(ctx: UseCaseContext, runId: string, proposal: Omit<CrmFollowUpProposal, "proof">) {
    const secret = this.env.getValue("JWT_SECRET")?.trim() || process.env.JWT_ACCESS_SECRET?.trim();
    if (!secret) {
      throw new ForbiddenError("Reviewed actions are unavailable");
    }
    return createHmac("sha256", secret)
      .update(
        stableDigest({
          purpose: "crm-reviewed-follow-up:v1",
          tenantId: ctx.tenantId,
          workspaceId: ctx.workspaceId,
          userId: ctx.userId,
          runId,
          proposal,
        })
      )
      .digest("hex");
  }
  private date(dueAt: string) {
    const due = Date.parse(dueAt),
      now = this.clock.now().getTime();
    if (due < now || due > now + 366 * 86400000) {
      throw new ValidationError("Choose a due date within the next year");
    }
  }
  async propose(raw: unknown, ctx: UseCaseContext, runId = "manual") {
    const input = CrmFollowUpSelectionSchema.parse(raw);
    await this.assertBoardAi(await this.actor(ctx), runId);
    this.date(input.dueAt);
    const signal = await this.queries.source(ctx.tenantId, input.dealId, this.clock.now());
    if (!signal) {
      throw new NotFoundError("Deal not found");
    }
    if (signal.status !== "OPEN") {
      throw new ConflictError("Review an open deal");
    }
    if (signal.openFollowUps) {
      throw new ConflictError("This deal already has an open follow-up; review its activities");
    }
    const pipeline = await this.pipelines.getById(ctx.tenantId, signal.pipelineId);
    if (pipeline.isArchived) {
      throw new ConflictError("This pipeline is archived");
    }
    const now = this.clock.now();
    const proposal = {
      ...input,
      action: "createCrmFollowUp" as const,
      proposalId: randomUUID(),
      title: signal.source.title,
      sourceVersion: signal.source.sourceVersion,
      retrievedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 10 * 60000).toISOString(),
    };
    await this.assertBoardAi(await this.actor(ctx), runId);
    return CrmFollowUpProposalSchema.parse({ ...proposal, proof: this.sign(ctx, runId, proposal) });
  }
  async apply(raw: unknown, ctx: UseCaseContext, confirmed: boolean, runId = "manual") {
    if (!confirmed) {
      throw new ForbiddenError("Approve this exact follow-up before applying it");
    }
    const proposal = CrmFollowUpProposalSchema.parse(raw),
      actor = await this.actor(ctx);
    const { proof, ...unsigned } = proposal;
    const expected = this.sign(ctx, runId, unsigned);
    if (!timingSafeEqual(Buffer.from(proof, "hex"), Buffer.from(expected, "hex"))) {
      throw new ForbiddenError("The reviewed proposal changed or belongs to another context");
    }
    if (!(await this.queries.source(actor.tenantId, proposal.dealId, this.clock.now()))) {
      throw new NotFoundError("Deal not found");
    }
    const result = await this.commands.runTransactional(
      JSON.stringify(["crm.follow-up.apply", actor, runId, proposal.proposalId]),
      async (tx) => {
        await this.assertBoardAi(await this.actor(ctx, tx), runId);
        if (Date.parse(proposal.expiresAt) <= this.clock.now().getTime()) {
          throw new ConflictError("The proposal expired; review the current deal again");
        }
        this.date(proposal.dueAt);
        const current = await this.queries.source(
          actor.tenantId,
          proposal.dealId,
          this.clock.now(),
          tx,
          true
        );
        if (!current) {
          throw new NotFoundError("Deal not found");
        }
        if (
          current.status !== "OPEN" ||
          current.openFollowUps ||
          current.source.sourceVersion !== proposal.sourceVersion
        ) {
          throw new ConflictError("The source changed; review the current deal again");
        }
        if ((await this.pipelines.getById(actor.tenantId, current.pipelineId, tx)).isArchived) {
          throw new ConflictError("This pipeline is archived");
        }
        const created = await this.app.createActivity.execute(
          {
            type: "TASK",
            subject: proposal.subject,
            dueAt: proposal.dueAt,
            dealId: proposal.dealId,
            assignedToUserId: actor.userId,
            metadata: {
              reviewedProposalId: proposal.proposalId,
              sourceVersion: proposal.sourceVersion,
            },
          },
          { ...ctx, transaction: tx }
        );
        if (isErr(created)) {
          throw created.error;
        }
        await this.assertBoardAi(await this.actor(ctx, tx), runId);
        return CrmFollowUpResultSchema.parse({
          activityId: created.value.activity.id,
          dealId: proposal.dealId,
          subject: proposal.subject,
          dueAt: proposal.dueAt,
          path: "/crm/deals/" + encodeURIComponent(proposal.dealId),
        });
      },
      stableDigest(proposal)
    );
    await this.actor(ctx);
    if (!(await this.queries.source(actor.tenantId, proposal.dealId, this.clock.now()))) {
      throw new NotFoundError("Deal not found");
    }
    return result;
  }
}
