import type {
  CreateDealInput,
  EditDealCell,
  ListDealsInput,
  DealBoardTotals,
  DealBoardSignalsInput,
  DealTableFilters,
  ReorderDeal,
  CreateDealPipeline,
  DealPipeline,
  UpdateDealPipeline,
  UpdateDealInput,
  ListDealsOutput,
  PipelineConfig,
  DealDto,
} from "@corely/contracts";
import {
  DealPipelineSchema,
  DealBoardTotalsSchema,
  DealBoardOwnerTotalsSchema,
  DealBoardSignalsOutputSchema,
  ListDealPipelinesOutputSchema,
  PipelineConfigSchema,
} from "@corely/contracts";
import { apiClient } from "./api-client";
import { unwrapDealResponse } from "./crm-api.utils";

function boardTotalsQuery(pipelineId: string, filters: DealTableFilters) {
  const query = new URLSearchParams({ pipelineId });
  for (const [key, value] of Object.entries(filters)) {
    if (value) {
      query.set(key, value);
    }
  }
  return query;
}

export const crmDealsApi = {
  async getDealBoardSignals(input: DealBoardSignalsInput) {
    return DealBoardSignalsOutputSchema.parse(
      await apiClient.post<unknown>("/crm/deals/board-signals", input)
    );
  },

  async editDealCell(id: string, input: EditDealCell): Promise<DealDto> {
    return unwrapDealResponse(await apiClient.post<unknown>(`/crm/deals/${id}/edit-cell`, input));
  },

  async getBoardTotals(
    pipelineId: string,
    filters: DealTableFilters = {}
  ): Promise<DealBoardTotals> {
    const query = boardTotalsQuery(pipelineId, filters);
    const totals = DealBoardTotalsSchema.parse(
      await apiClient.get<unknown>(`/crm/deals/board-totals?${query}`)
    );
    if (Object.values(filters).some(Boolean) && !totals.filtered) {
      throw new Error("Filtered deal totals are unavailable.");
    }
    return totals;
  },

  async getBoardOwnerTotals(pipelineId: string, filters: DealTableFilters) {
    const query = boardTotalsQuery(pipelineId, filters);
    query.set("groupBy", "owner");
    const totals = DealBoardOwnerTotalsSchema.parse(
      await apiClient.get<unknown>(`/crm/deals/board-totals?${query}`)
    );
    if (Object.values(filters).some(Boolean) && !totals.filtered) {
      throw new Error("Filtered deal totals are unavailable.");
    }
    return totals;
  },

  async reorderDeal(id: string, input: ReorderDeal): Promise<DealDto> {
    return unwrapDealResponse(await apiClient.post<unknown>(`/crm/deals/${id}/reorder`, input));
  },

  async getDealPipeline(): Promise<PipelineConfig> {
    return PipelineConfigSchema.parse(await apiClient.get<unknown>("/crm/deals/pipeline"));
  },

  async listDealPipelines(): Promise<DealPipeline[]> {
    const output = ListDealPipelinesOutputSchema.parse(
      await apiClient.get<unknown>("/crm/pipelines")
    );
    return output.items;
  },

  async getNamedDealPipeline(id: string): Promise<DealPipeline> {
    return DealPipelineSchema.parse(
      await apiClient.get<unknown>(`/crm/pipelines/${encodeURIComponent(id)}`)
    );
  },

  async createDealPipeline(input: CreateDealPipeline): Promise<DealPipeline> {
    return DealPipelineSchema.parse(await apiClient.post<unknown>("/crm/pipelines", input));
  },

  async updateDealPipeline(id: string, input: UpdateDealPipeline): Promise<DealPipeline> {
    return DealPipelineSchema.parse(
      await apiClient.patch<unknown>(`/crm/pipelines/${encodeURIComponent(id)}`, input)
    );
  },

  async createDeal(input: CreateDealInput, idempotencyKey?: string): Promise<DealDto> {
    const response = await apiClient.post<unknown>("/crm/deals", input, { idempotencyKey });
    return unwrapDealResponse(response);
  },

  async updateDeal(id: string, patch: Partial<UpdateDealInput>): Promise<DealDto> {
    const response = await apiClient.patch<unknown>(`/crm/deals/${id}`, patch);
    return unwrapDealResponse(response);
  },

  async moveDealStage(
    id: string,
    newStageId: string,
    expectedVersion?: number,
    idempotencyKey: string = crypto.randomUUID()
  ): Promise<DealDto> {
    const response = await apiClient.post<unknown>(
      `/crm/deals/${id}/move-stage`,
      {
        newStageId,
        expectedVersion,
      },
      { idempotencyKey }
    );
    return unwrapDealResponse(response);
  },

  async markDealWon(id: string, wonAt?: string, expectedVersion?: number): Promise<DealDto> {
    const response = await apiClient.post<unknown>(`/crm/deals/${id}/mark-won`, {
      wonAt,
      expectedVersion,
    });
    return unwrapDealResponse(response);
  },

  async markDealLost(
    id: string,
    lostReason?: string,
    lostAt?: string,
    expectedVersion?: number
  ): Promise<DealDto> {
    const response = await apiClient.post<unknown>(`/crm/deals/${id}/mark-lost`, {
      reason: lostReason,
      lostAt,
      expectedVersion,
    });
    return unwrapDealResponse(response);
  },

  async getDeal(id: string): Promise<DealDto> {
    const response = await apiClient.get<unknown>(`/crm/deals/${id}`);
    return unwrapDealResponse(response);
  },

  async listDeals(
    params?: Omit<ListDealsInput, "limit" | "status"> & {
      status?: string;
      pageSize?: number;
    }
  ): Promise<{ deals: DealDto[]; nextCursor?: string }> {
    const queryParams = new URLSearchParams();
    if (params?.q) {
      queryParams.set("q", params.q);
    }
    if (params?.sortBy) {
      queryParams.set("sortBy", params.sortBy);
    }
    if (params?.sortDirection) {
      queryParams.set("sortDirection", params.sortDirection);
    }
    if (params?.boardOrder) {
      queryParams.append("boardOrder", "true");
    }
    if (params?.pipelineId) {
      queryParams.append("pipelineId", params.pipelineId);
    }
    if (params?.partyId) {
      queryParams.append("partyId", params.partyId);
    }
    if (params?.stageId) {
      queryParams.append("stageId", params.stageId);
    }
    if (params?.status) {
      queryParams.append("status", params.status);
    }
    if (params?.ownerUserId) {
      queryParams.append("ownerUserId", params.ownerUserId);
    }
    if (params?.cursor) {
      queryParams.append("cursor", params.cursor);
    }
    if (params?.pageSize) {
      queryParams.append("pageSize", params.pageSize.toString());
    }
    const queryString = queryParams.toString();
    const endpoint = queryString ? `/crm/deals?${queryString}` : "/crm/deals";

    const response = await apiClient.get<ListDealsOutput>(endpoint);
    return { deals: response.items, nextCursor: response.nextCursor ?? undefined };
  },
};
