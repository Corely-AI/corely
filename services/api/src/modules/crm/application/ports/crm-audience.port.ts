import type {
  CrmContactFilter,
  CrmEmailPermissionBasis,
  CrmSuppressionReason,
} from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

export interface StoredCrmEmailPermission {
  partyId: string;
  basis: CrmEmailPermissionBasis;
  source: string | null;
  grantedAt: Date | null;
  reason: string | null;
  recordedByUserId: string | null;
  updatedAt: Date;
}

export interface StoredCrmSuppression {
  id: string;
  email: string;
  reason: CrmSuppressionReason;
  source: string | null;
  note: string | null;
  createdByUserId: string | null;
  createdAt: Date;
}

export interface StoredCrmSegment {
  id: string;
  name: string;
  description: string | null;
  filter: CrmContactFilter;
  createdByUserId: string;
  createdAt: Date;
  updatedAt: Date;
}

export type CrmWorkspaceScope = { tenantId: string; workspaceId: string };

/** Storage for the email permission basis on contacts. Tenant-scoped like contacts. */
export interface CrmEmailPermissionRepositoryPort {
  get(
    tenantId: string,
    partyId: string,
    tx?: TransactionContext
  ): Promise<StoredCrmEmailPermission | null>;
  upsert(
    tenantId: string,
    value: Omit<StoredCrmEmailPermission, "updatedAt">,
    tx: TransactionContext
  ): Promise<StoredCrmEmailPermission>;
  /** Party IDs whose recorded basis is one of `bases`. Throws above `limit`. */
  partyIdsWithBasis(
    tenantId: string,
    bases: readonly CrmEmailPermissionBasis[],
    limit: number
  ): Promise<string[]>;
  /** Recorded bases for the given parties. */
  basesFor(tenantId: string, partyIds: string[]): Promise<Map<string, CrmEmailPermissionBasis>>;
}

/** One suppression list per workspace; addresses are stored lowercased. */
export interface CrmSuppressionRepositoryPort {
  list(
    scope: CrmWorkspaceScope,
    input: { q?: string; reason?: CrmSuppressionReason; cursor?: string; pageSize: number }
  ): Promise<{ items: StoredCrmSuppression[]; nextCursor: string | null }>;
  findById(
    scope: CrmWorkspaceScope,
    id: string,
    tx?: TransactionContext
  ): Promise<StoredCrmSuppression | null>;
  /** Adds the address unless already present; returns the stored row either way. */
  add(
    scope: CrmWorkspaceScope,
    value: Omit<StoredCrmSuppression, "id" | "createdAt">,
    tx?: TransactionContext
  ): Promise<{ suppression: StoredCrmSuppression; created: boolean }>;
  remove(scope: CrmWorkspaceScope, id: string, tx: TransactionContext): Promise<void>;
  /** The lowercased addresses among `emails` that are suppressed. */
  suppressedAmong(
    scope: CrmWorkspaceScope,
    emails: string[],
    tx?: TransactionContext
  ): Promise<Set<string>>;
}

export interface CrmSegmentRepositoryPort {
  list(scope: CrmWorkspaceScope, page?: { after?: string }): Promise<StoredCrmSegment[]>;
  findById(
    scope: CrmWorkspaceScope,
    id: string,
    tx?: TransactionContext
  ): Promise<StoredCrmSegment | null>;
  findByName(
    scope: CrmWorkspaceScope,
    name: string,
    tx?: TransactionContext
  ): Promise<StoredCrmSegment | null>;
  create(
    scope: CrmWorkspaceScope,
    value: Omit<StoredCrmSegment, "id" | "createdAt" | "updatedAt">,
    tx: TransactionContext
  ): Promise<StoredCrmSegment>;
}

export const CRM_EMAIL_PERMISSION_REPOSITORY = "crm/email-permission-repository";
export const CRM_SUPPRESSION_REPOSITORY = "crm/suppression-repository";
export const CRM_SEGMENT_REPOSITORY = "crm/segment-repository";
