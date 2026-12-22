import type { DealAggregate } from "../../domain/deal.aggregate";
import type { TransactionContext } from "@corely/kernel";
import type {
  DealBoardTotals,
  DealBoardOwnerTotals,
  DealPipeline,
  DealTableFilters,
  ListDealsInput,
  PipelineConfig,
  ReorderDeal,
} from "@corely/contracts";

export type DealStageTransition = {
  tenantId: string;
  dealId: string;
  fromStageId: string | null;
  toStageId: string;
  transitionedByUserId: string | null;
  transitionedAt: Date;
};

export type RelocationDeal = Pick<DealAggregate, "id" | "stageId" | "pipelineId" | "version">;

export type ListDealsFilters = Omit<ListDealsInput, "cursor" | "limit"> & { partyIds?: string[] };

export type ListDealsResult = {
  items: DealAggregate[];
  nextCursor?: string | null;
};

export type DealBoardPlacement = Pick<ReorderDeal, "beforeDealId" | "afterDealId">;

export interface DealRepoPort {
  findBoardCardRecords(
    tenantId: string,
    pipelineId: string,
    dealIds: string[]
  ): Promise<{ id: string; partyId: string; companyId: string | null }[]>;
  boardTotals(tenantId: string, pipelineId: string): Promise<DealBoardTotals>;
  boardTotals(
    tenantId: string,
    pipelineId: string,
    filters: DealTableFilters
  ): Promise<DealBoardTotals>;
  boardOwnerTotals(
    tenantId: string,
    pipelineId: string,
    filters: DealTableFilters
  ): Promise<DealBoardOwnerTotals>;
  reorder(
    tenantId: string,
    dealId: string,
    pipelineId: string,
    stageId: string,
    placement: DealBoardPlacement,
    tx: TransactionContext
  ): Promise<void>;
  findPipeline(tenantId: string, tx?: TransactionContext): Promise<PipelineConfig | null>;
  listPipelines(tenantId: string): Promise<DealPipeline[]>;
  findNamedPipeline(
    tenantId: string,
    id: string,
    tx?: TransactionContext
  ): Promise<DealPipeline | null>;
  putPipeline(tenantId: string, pipeline: DealPipeline, tx: TransactionContext): Promise<void>;
  lockPipeline(tenantId: string, pipelineId: string, tx: TransactionContext): Promise<void>;
  findOpenPipelineDeals(
    tenantId: string,
    pipelineId: string,
    stages: readonly string[] | null,
    limit: number | undefined,
    tx: TransactionContext
  ): Promise<RelocationDeal[]>;
  relocateOpenDeals(
    tenantId: string,
    deals: readonly RelocationDeal[],
    destination: string,
    now: Date,
    userId: string | undefined,
    correlationId: string | undefined,
    tx: TransactionContext
  ): Promise<void>;
  findById(
    tenantId: string,
    dealId: string,
    tx?: TransactionContext
  ): Promise<DealAggregate | null>;
  getPartyIdForActivityLink(
    tenantId: string,
    dealId: string,
    tx: TransactionContext
  ): Promise<string | null>;
  list(
    tenantId: string,
    filters: ListDealsFilters,
    pageSize?: number,
    cursor?: string
  ): Promise<ListDealsResult>;
  create(tenantId: string, deal: DealAggregate, tx?: TransactionContext): Promise<void>;
  update(tenantId: string, deal: DealAggregate, tx?: TransactionContext): Promise<void>;
  recordStageTransition(transition: DealStageTransition, tx?: TransactionContext): Promise<void>;
  getStageTransitions(
    tenantId: string,
    dealId: string,
    limit?: number
  ): Promise<DealStageTransition[]>;
}

export const DEAL_REPO_PORT = "crm/deal-repository";
