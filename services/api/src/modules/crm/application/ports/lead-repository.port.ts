import type { CrmSalesHistory, LeadFieldPatch, LeadStatus } from "@corely/contracts";
import type { LeadAggregate } from "../../domain/lead.aggregate";
import type { TransactionContext } from "@corely/kernel";

export type ListLeadsFilters = {
  status?: string;
  includeClosed?: boolean;
  search?: string;
};

export interface LeadRepoPort {
  history(tenantId: string, ids: string[]): Promise<CrmSalesHistory>;
  create(tenantId: string, lead: LeadAggregate, tx?: TransactionContext): Promise<void>;
  update(tenantId: string, lead: LeadAggregate, tx?: TransactionContext): Promise<void>;
  updateFields(
    tenantId: string,
    lead: LeadAggregate,
    fields: LeadFieldPatch,
    tx: TransactionContext
  ): Promise<void>;
  findById(tenantId: string, id: string, tx?: TransactionContext): Promise<LeadAggregate | null>;
  findByConvertedDealId(tenantId: string, dealId: string): Promise<LeadAggregate | null>;
  findLatestByEmail(tenantId: string, email: string): Promise<LeadAggregate | null>;
  touchLastRepliedAt(
    tenantId: string,
    id: string,
    repliedAt: Date,
    tx?: TransactionContext
  ): Promise<void>;
  changeStatus(
    tenantId: string,
    id: string,
    expected: LeadStatus,
    status: LeadStatus,
    at: Date,
    tx: TransactionContext,
    reason: "manual" | "outreach_accepted" | "human_reply"
  ): Promise<boolean>;
  list(tenantId: string, filters?: ListLeadsFilters): Promise<LeadAggregate[]>;
  listPage(
    tenantId: string,
    filters: Pick<ListLeadsFilters, "status" | "includeClosed">,
    pageSize: number,
    cursor?: string
  ): Promise<{ items: LeadAggregate[]; nextCursor: string | null }>;
}

export const LEAD_REPO_PORT = Symbol("LEAD_REPO_PORT");
