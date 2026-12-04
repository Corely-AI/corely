import { describe, expect, it, vi } from "vitest";
import type { TransactionContext } from "@corely/kernel";
import { DEFAULT_DEAL_PIPELINE_ID, DEFAULT_PIPELINE_STAGES } from "@corely/contracts";
import { mock } from "vitest-mock-extended";
import { DealAggregate } from "../../../domain/deal.aggregate";
import type { DealRepoPort } from "../../ports/deal-repository.port";
import type { EnrollmentRepoPort } from "../../ports/enrollment-repository.port";
import type { DealPipelineService } from "../../deal-pipeline.service";
import { DealTransitionService } from "../../services/deal-transition.service";
import { MarkDealWonUseCase } from "./mark-deal-won.usecase";
import { MarkDealLostUseCase } from "../mark-deal-lost/mark-deal-lost.usecase";

function fixture() {
  const tenantId = "tenant-1";
  const now = new Date("2026-03-02T10:00:00.000Z");
  const ctx = { tenantId, userId: "user-1" };
  const tx = {} as TransactionContext;
  const deal = DealAggregate.createDeal({
    id: "deal-1",
    tenantId,
    title: "Sales pilot",
    partyId: "party-1",
    stageId: "lead",
    createdAt: now,
  });
  const deals = mock<DealRepoPort>();
  const enrollments = mock<EnrollmentRepoPort>();
  const pipelines =
    mock<Pick<DealPipelineService, "withinPipeline" | "getById" | "persistTransition">>();
  deals.findById.mockResolvedValue(deal);
  vi.mocked(pipelines.withinPipeline).mockImplementation((_tenant, _pipeline, operation) =>
    operation(tx)
  );
  pipelines.getById.mockResolvedValue({
    id: DEFAULT_DEAL_PIPELINE_ID,
    name: "Sales",
    description: null,
    version: 0,
    isArchived: false,
    stages: DEFAULT_PIPELINE_STAGES,
  });
  pipelines.persistTransition.mockImplementation(async (record) => {
    record.version += 1;
  });
  const transitions = new DealTransitionService(deals, enrollments, { now: () => now }, pipelines, [
    {
      tenantId,
      check: ({ reason }) => (reason?.trim() ? undefined : "Enter a reason."),
    },
  ]);
  return { ctx, tx, deal, enrollments, pipelines, transitions };
}

describe("Deal close sequence cancellation", () => {
  it("cancels pending enrollments with the same transaction when marking a deal won", async () => {
    const { ctx, tx, deal, enrollments, pipelines, transitions } = fixture();
    const useCase = new MarkDealWonUseCase(transitions);
    expect(await useCase.execute({ dealId: deal.id, expectedVersion: 0 }, ctx)).toMatchObject({
      ok: true,
      value: { deal: { stageId: "won", status: "WON", version: 1 } },
    });
    expect(enrollments.cancelPendingByDealContext).toHaveBeenCalledWith(ctx.tenantId, deal.id, tx);
    expect(pipelines.persistTransition).toHaveBeenCalledWith(deal, "lead", ctx, tx);
  });

  it("applies the registered loss policy before writing and preserves idempotent retries", async () => {
    const { ctx, tx, deal, enrollments, pipelines, transitions } = fixture();
    const useCase = new MarkDealLostUseCase(transitions);
    const rejected = await useCase.execute({ dealId: deal.id, reason: "  " }, ctx);
    expect(rejected).toMatchObject({ ok: false, error: { code: "Crm:DealLossPolicyRejected" } });
    expect(pipelines.persistTransition).not.toHaveBeenCalled();
    const input = { dealId: deal.id, reason: "No budget", expectedVersion: 0 };
    const accepted = await useCase.execute(input, ctx);
    expect(accepted).toMatchObject({
      ok: true,
      value: { deal: { stageId: "lost", status: "LOST", lostReason: "No budget" } },
    });
    expect(await useCase.execute(input, ctx)).toEqual(accepted);
    expect(enrollments.cancelPendingByDealContext).toHaveBeenCalledTimes(1);
    expect(enrollments.cancelPendingByDealContext).toHaveBeenCalledWith(ctx.tenantId, deal.id, tx);
    expect(pipelines.persistTransition).toHaveBeenCalledTimes(1);
  });

  it("repairs pending enrollments when retrying a matching legacy close", async () => {
    const { ctx, tx, deal, enrollments, pipelines, transitions } = fixture();
    const closedAt = new Date("2026-03-01T10:00:00.000Z");
    deal.markWon(closedAt, closedAt);
    expect(
      await new MarkDealWonUseCase(transitions).execute({ dealId: deal.id }, ctx)
    ).toMatchObject({ ok: true, value: { deal: { status: "WON" } } });
    expect(enrollments.cancelPendingByDealContext).toHaveBeenCalledWith(ctx.tenantId, deal.id, tx);
    expect(pipelines.persistTransition).not.toHaveBeenCalled();
  });

  it("rejects a stale outcome without altering the deal", async () => {
    const { ctx, deal, enrollments, pipelines, transitions } = fixture();
    deal.version = 2;
    const result = await new MarkDealWonUseCase(transitions).execute(
      { dealId: deal.id, expectedVersion: 1 },
      ctx
    );
    expect(result).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(deal.status).toBe("OPEN");
    expect(pipelines.persistTransition).not.toHaveBeenCalled();
    expect(enrollments.cancelPendingByDealContext).not.toHaveBeenCalled();
  });
});
