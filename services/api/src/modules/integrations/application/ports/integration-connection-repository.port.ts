import type { TransactionContext } from "@corely/kernel";
import type { IntegrationConnectionStatus, IntegrationKind } from "@corely/contracts";
import type { IntegrationConnectionEntity } from "../../domain/integration-connection.entity";

export interface IntegrationConnectionRepositoryPort {
  findResendRecipientTenants(recipients: readonly string[]): Promise<string[]>;
  create(connection: IntegrationConnectionEntity, tx?: TransactionContext): Promise<void>;
  update(connection: IntegrationConnectionEntity, tx?: TransactionContext): Promise<void>;
  updateWorkspaceStatus(
    tenantId: string,
    workspaceId: string,
    id: string,
    status: IntegrationConnectionStatus,
    tx: TransactionContext
  ): Promise<void>;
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
