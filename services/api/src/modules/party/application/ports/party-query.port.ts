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

/** IDs another module resolved for a contact filter (custom fields, email permission). */
export interface SalesIdentityScope {
  /** Only these parties may match. An empty array matches nothing. */
  restrictIds?: string[];
  /** These parties never match. */
  excludeIds?: string[];
}

/** One contact of a filtered audience, with the fields merge fields need. */
export interface SalesAudienceMember {
  id: string;
  displayName: string;
  firstName: string | null;
  lastName: string | null;
  organizationName: string | null;
  email: string | null;
}

export interface PartyQueryPort {
  searchSalesIdentityIds(
    tenantId: string,
    kind: PartyKind,
    query: string,
    limit: number
  ): Promise<string[]>;
  identityGroupIds(tenantId: string, id: string, tx?: TransactionContext): Promise<string[]>;
  listSalesIdentities(
    tenantId: string,
    input: ListCrmIdentities,
    scope?: SalesIdentityScope
  ): Promise<CrmIdentityPage>;
  /** Every matching contact, in list order. Returns at most `limit + 1` so callers detect excess. */
  listSalesAudience(
    tenantId: string,
    input: Omit<ListCrmIdentities, "cursor" | "pageSize" | "includeCount">,
    scope: SalesIdentityScope,
    limit: number
  ): Promise<SalesAudienceMember[]>;
  identityExists(tenantId: string, partyId: string, tx?: TransactionContext): Promise<boolean>;
  hasRoles(
    tenantId: string,
    partyId: string,
    roles: readonly PartyRoleType[],
    tx?: TransactionContext
  ): Promise<boolean>;
  findPeopleByEmail(tenantId: string, email: string, tx?: TransactionContext): Promise<string[]>;
  hasMatchingEmail(tenantId: string, email: string, tx?: TransactionContext): Promise<boolean>;
  getSalesIdentity(
    tenantId: string,
    partyId: string,
    tx?: TransactionContext
  ): Promise<PartyDto | null>;
  getLifecycleHistory(tenantId: string, partyId: string): Promise<PartyLifecycleTransitionDTO[]>;
}

export const PARTY_QUERY_PORT = "party/party-query";
