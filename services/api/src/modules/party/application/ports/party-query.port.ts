import type { TransactionContext } from "@corely/kernel";
import type {
  CrmIdentityPage,
  ListCrmIdentities,
  PartyDto,
  PartyKind,
  PartyRoleType,
} from "@corely/contracts";
import { type PartyLifecycleStatus } from "../../domain/party.aggregate";

export interface PartyLifecycleTransitionDTO {
  id: string;
  fromStatus: PartyLifecycleStatus | null;
  toStatus: PartyLifecycleStatus;
  reason: string | null;
  changedByUserId: string | null;
  changedAt: Date;
}

export interface PartyQueryPort {
  searchSalesIdentityIds(
    tenantId: string,
    kind: PartyKind,
    query: string,
    limit: number
  ): Promise<string[]>;
  identityGroupIds(tenantId: string, id: string, tx?: TransactionContext): Promise<string[]>;
  listSalesIdentities(tenantId: string, input: ListCrmIdentities): Promise<CrmIdentityPage>;
  identityExists(tenantId: string, partyId: string, tx?: TransactionContext): Promise<boolean>;
  hasRoles(
    tenantId: string,
    partyId: string,
    roles: readonly PartyRoleType[],
    tx?: TransactionContext
  ): Promise<boolean>;
  hasMatchingEmail(tenantId: string, email: string, tx?: TransactionContext): Promise<boolean>;
  getSalesIdentity(
    tenantId: string,
    partyId: string,
    tx?: TransactionContext
  ): Promise<PartyDto | null>;
  getLifecycleHistory(tenantId: string, partyId: string): Promise<PartyLifecycleTransitionDTO[]>;
}

export const PARTY_QUERY_PORT = "party/party-query";
