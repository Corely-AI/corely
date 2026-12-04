import { Inject, Injectable } from "@nestjs/common";
import { type TransactionContext, NotFoundError, ValidationError } from "@corely/kernel";
import { PARTY_QUERY_PORT, type PartyQueryPort } from "../../../party/public";
import { DEAL_REPO_PORT, type DealRepoPort } from "../ports/deal-repository.port";
import { LEAD_REPO_PORT, type LeadRepoPort } from "../ports/lead-repository.port";

@Injectable()
export class CrmRecordLinksService {
  constructor(
    @Inject(PARTY_QUERY_PORT) private readonly parties: PartyQueryPort,
    @Inject(DEAL_REPO_PORT) private readonly deals: DealRepoPort,
    @Inject(LEAD_REPO_PORT) private readonly leads: LeadRepoPort
  ) {}
  groupIds(tenantId: string, id: string, tx?: TransactionContext) {
    return this.parties.identityGroupIds(tenantId, id, tx);
  }
  async assertValid(
    tenantId: string,
    links: { partyId?: string; dealId?: string; leadId?: string },
    tx?: TransactionContext
  ) {
    if (links.partyId && !(await this.parties.identityExists(tenantId, links.partyId, tx))) {
      throw new NotFoundError("Customer or contact not found");
    }
    if (links.dealId) {
      const deal = await this.deals.findById(tenantId, links.dealId, tx);
      if (!deal) {
        throw new NotFoundError("Deal not found");
      }
      if (
        links.partyId &&
        !(await this.groupIds(tenantId, links.partyId, tx)).includes(deal.partyId)
      ) {
        throw new ValidationError("The deal belongs to a different customer or contact");
      }
    }
    if (links.leadId && !(await this.leads.findById(tenantId, links.leadId, tx))) {
      throw new NotFoundError("Lead not found");
    }
  }
}
