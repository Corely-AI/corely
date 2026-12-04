import { describe, expect, it, vi } from "vitest";
import { isOk, type LoggerPort } from "@corely/kernel";
import { DealAggregate } from "../../../domain/deal.aggregate";
import { toDealDto } from "../../mappers/deal-dto.mapper";
import type { DealRepoPort } from "../../ports/deal-repository.port";
import type { DealPipelineService } from "../../deal-pipeline.service";
import type { DealAiAnalyticsService } from "../../services/deal-ai-analytics.service";
import type { DealAiSnapshotRecord } from "../../ports/crm-ai-snapshot-repository.port";
import { GetDealAiRecommendationsUseCase } from "./get-deal-ai-recommendations.usecase";

describe("GetDealAiRecommendationsUseCase", () => {
  it("removes stage moves for a won deal with an open custom stage, including cached moves", async () => {
    const now = new Date();
    const deal = DealAggregate.createDeal({
      id: "deal",
      tenantId: "tenant",
      partyId: "party",
      title: "Synthetic sale",
      stageId: "discovery",
      pipelineId: "partner-sales",
      createdAt: now,
    });
    const analytics = {
      buildHealthContext: vi.fn<DealAiAnalyticsService["buildHealthContext"]>(async () => ({
        deal: toDealDto(deal),
        health: {
          dealId: deal.id,
          status: "GOOD",
          explanation: "Synthetic result",
          confidence: 0.9,
          winProbability: 0.8,
          lowConfidence: false,
          forecastCloseDate: null,
          forecastRange: null,
          topFactors: [],
          computedAt: now.toISOString(),
        },
        activities: [],
        timelineItems: [],
      })),
    };
    const pipeline = {
      getById: vi.fn<DealPipelineService["getById"]>().mockResolvedValue({
        id: "partner-sales",
        name: "Partner sales",
        description: null,
        isArchived: false,
        version: 1,
        stages: [
          { id: "discovery", name: "Discovery", isClosedStage: false, orderIndex: 0 },
          { id: "proposal", name: "Proposal", isClosedStage: false, orderIndex: 1 },
        ],
      }),
    };
    const deals = { findById: vi.fn<DealRepoPort["findById"]>().mockResolvedValue(deal) };
    const logger: LoggerPort = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    let cached: DealAiSnapshotRecord | null = null;
    const snapshots = {
      findLatestActive: async () => cached,
      save: async (record: DealAiSnapshotRecord) => {
        cached = record;
      },
    };
    const useCase = new GetDealAiRecommendationsUseCase(
      snapshots,
      analytics as DealAiAnalyticsService,
      logger,
      pipeline as DealPipelineService,
      deals as DealRepoPort
    );
    const ctx = { tenantId: deal.tenantId, workspaceId: "workspace", userId: "user" };
    const list = async (forceRefresh = false) => {
      const result = await useCase.execute({ dealId: deal.id, forceRefresh }, ctx);
      if (!isOk(result)) {
        throw result.error;
      }
      return result.value.recommendations.map((recommendation) => recommendation.type);
    };
    expect(await list()).toContain("stageMove");
    expect(pipeline.getById).toHaveBeenCalledWith(ctx.tenantId, "partner-sales");
    pipeline.getById.mockResolvedValue({
      id: "partner-sales",
      name: "Partner sales",
      description: null,
      isArchived: false,
      version: 2,
      stages: [
        { id: "discovery", name: "Discovery", isClosedStage: false, orderIndex: 0 },
        { id: "proposal", name: "Proposal", isClosedStage: false, isRetired: true, orderIndex: 1 },
      ],
    });
    expect(await list()).not.toContain("stageMove");
    pipeline.getById.mockResolvedValue({
      ...(await pipeline.getById(ctx.tenantId, deal.pipelineId)),
      stages: [
        { id: "discovery", name: "Discovery", isClosedStage: false, orderIndex: 0 },
        { id: "review", name: "Review", isClosedStage: false, orderIndex: 1 },
        { id: "proposal", name: "Proposal", isClosedStage: false, orderIndex: 2 },
      ],
    });
    expect(await list()).not.toContain("stageMove");
    deal.moveToStage("review", now);
    expect(await list()).toContain("stageMove");
    deal.markWon(now, now);
    expect(await list()).not.toContain("stageMove");
    expect(await list(true)).not.toContain("stageMove");
  });
});
