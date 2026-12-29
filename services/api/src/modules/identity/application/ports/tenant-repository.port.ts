import type { TransactionContext } from "@corely/kernel";
import { type Tenant } from "../../domain/entities/tenant.entity";
import type { TenantStatus } from "@corely/contracts";
import { ConflictError } from "../../../../shared/errors/domain-errors";

/** Another tenant already uses the slug, possibly inserted since it was last checked. */
export class TenantSlugTakenError extends ConflictError {
  constructor() {
    super("Tenant slug is already in use");
  }
}

export interface ListTenantsRepoQuery {
  q?: string;
  workspaceMatchTenantIds?: string[];
  status?: TenantStatus;
  page: number;
  pageSize: number;
  sort?: string;
}

export interface ListTenantsRepoResult {
  items: Tenant[];
  signupEmails: ReadonlyMap<string, string>;
  total: number;
}

/**
 * Tenant Repository Port (Interface)
 */
export interface TenantRepositoryPort {
  /**
   * Create a new tenant
   * @throws TenantSlugTakenError when the slug is already in use
   */
  create(tenant: Tenant, tx?: TransactionContext): Promise<Tenant>;

  /**
   * Find tenant by ID
   */
  findById(id: string): Promise<Tenant | null>;

  /**
   * Find tenant by slug
   */
  findBySlug(slug: string, tx?: TransactionContext): Promise<Tenant | null>;

  /**
   * List all tenants (host-level)
   */
  listAll(query: ListTenantsRepoQuery): Promise<ListTenantsRepoResult>;

  /**
   * Check if slug exists
   */
  slugExists(slug: string): Promise<boolean>;

  /**
   * Update tenant
   */
  update(tenant: Tenant): Promise<Tenant>;
}

export const TENANT_REPOSITORY_TOKEN = "identity/tenant-repository";
