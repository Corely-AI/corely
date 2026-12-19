import type { TransactionContext } from "@corely/kernel";
import type { IntegrationConnectionStatus, IntegrationKind } from "@corely/contracts";
import type {
  IntegrationConnectionEntity,
  IntegrationConnectionProps,
} from "../../domain/integration-connection.entity";

export interface IntegrationConnectionRepositoryPort {
  findResendRecipientTenants(recipients: readonly string[]): Promise<string[]>;
  create(connection: IntegrationConnectionEntity, tx?: TransactionContext): Promise<void>;
  update(connection: IntegrationConnectionEntity, tx?: TransactionContext): Promise<void>;
  /**
   * Writes the connection only while the stored row is still the one that was read (`expected`):
   * same `updatedAt`, status, encrypted secret and config. Returns false when another writer
   * changed it meanwhile, such as a token refresh, a disconnect or a sign-in, so a stale snapshot
   * never overwrites their result. The credential fields are compared as well as the timestamp
   * because two writes can land in the same millisecond.
   */
  updateIfUnchanged(
    connection: IntegrationConnectionEntity,
    expected: IntegrationConnectionProps,
    tx?: TransactionContext
  ): Promise<boolean>;
  updateWorkspaceStatus(
    tenantId: string,
    workspaceId: string,
    id: string,
    status: IntegrationConnectionStatus,
    tx: TransactionContext
  ): Promise<void>;
  /**
   * Replaces the secret and/or status only while the stored secret still equals
   * `expectedSecretEncrypted` (compare-and-set). Returns false when another writer got there
   * first, for example a concurrent token refresh or a reconnect.
   */
  replaceCredentialsIfUnchanged(input: {
    tenantId: string;
    id: string;
    expectedSecretEncrypted: string;
    secretEncrypted?: string;
    status?: IntegrationConnectionStatus;
  }): Promise<boolean>;
  findById(
    tenantId: string,
    id: string,
    tx?: TransactionContext
  ): Promise<IntegrationConnectionEntity | null>;
  list(
    tenantId: string,
    filter: {
      workspaceId?: string;
      kind?: IntegrationKind;
    },
    tx?: TransactionContext
  ): Promise<IntegrationConnectionEntity[]>;
  findActiveByKind(
    tenantId: string,
    workspaceId: string,
    kind: IntegrationKind
  ): Promise<IntegrationConnectionEntity | null>;
}

export const INTEGRATION_CONNECTION_REPOSITORY_PORT = "integrations/connection-repository";
