import { type DealAggregate, type DealStatus } from "../../domain/deal.aggregate";
import type { TransactionContext } from "@corely/kernel";
import type { PipelineConfig } from "@corely/contracts";

export type DealStageTransition = {
  tenantId: string;
  dealId: string;
  fromStageId: string | null;
  toStageId: string;
  transitionedByUserId: string | null;
  transitionedAt: Date;
};

export type ListDealsFilters = {
  partyId?: string;
  stageId?: string;
  status?: DealStatus;
  ownerUserId?: string;
};

export type ListDealsResult = {
  items: DealAggregate[];
  nextCursor?: string | null;
};

export interface DealRepoPort {
  findPipeline(tenantId: string, tx?: TransactionContext): Promise<PipelineConfig | null>;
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
  update(tenantId: string, deal: DealAggregate): Promise<void>;
  applyOpenStageTransition(
    transition: DealStageTransition & { fromStageId: string }
  ): Promise<DealAggregate | null>;
  recordStageTransition(transition: DealStageTransition): Promise<void>;
  getStageTransitions(
    tenantId: string,
    dealId: string,
    limit?: number
  ): Promise<DealStageTransition[]>;
}

export const DEAL_REPO_PORT = "crm/deal-repository";
