import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import type { TransactionContext } from "@corely/kernel";
import type {
  IntegrationAuthMethod,
  IntegrationConnectionStatus,
  IntegrationKind,
} from "@corely/contracts";
import { IntegrationConnectionEntity } from "../../domain/integration-connection.entity";
import {
  INTEGRATION_CONNECTION_REPOSITORY_PORT,
  type IntegrationConnectionRepositoryPort,
} from "../ports/integration-connection-repository.port";
import { IntegrationSecretsService } from "../../infrastructure/secrets/integration-secrets.service";

/** Secret-free description of a workspace connection for owning modules. */
export interface WorkspaceConnectionDescriptor {
  id: string;
  kind: IntegrationKind;
  status: IntegrationConnectionStatus;
  displayName: string | null;
  config: Record<string, unknown>;
  hasSecret: boolean;
  updatedAt: string;
}

export interface SaveWorkspaceConnectionInput {
  authMethod: IntegrationAuthMethod;
  displayName: string | null;
  config: Record<string, unknown>;
  /** Plain secret to encrypt. Omit to keep the stored secret. */
  secret?: string;
}

/**
 * Public Integrations interface for modules that own a provider-specific workflow
 * (for example Corely Time and Clockify). Callers authorize their own use case first;
 * this service always scopes reads and writes to the given tenant and workspace.
 */
@Injectable()
export class WorkspaceIntegrationConnections {
  constructor(
    @Inject(INTEGRATION_CONNECTION_REPOSITORY_PORT)
    private readonly repository: IntegrationConnectionRepositoryPort,
    private readonly secrets: IntegrationSecretsService
  ) {}

  async latest(
    tenantId: string,
    workspaceId: string,
    kind: IntegrationKind,
    tx?: TransactionContext
  ): Promise<WorkspaceConnectionDescriptor | null> {
    const rows = await this.repository.list(tenantId, { workspaceId, kind }, tx);
    const sorted = rows.sort((left, right) =>
      right.toObject().updatedAt.getTime() === left.toObject().updatedAt.getTime()
        ? right.toObject().id.localeCompare(left.toObject().id)
        : right.toObject().updatedAt.getTime() - left.toObject().updatedAt.getTime()
    );
    return sorted[0] ? describe(sorted[0]) : null;
  }

  async save(
    tenantId: string,
    workspaceId: string,
    kind: IntegrationKind,
    input: SaveWorkspaceConnectionInput,
    tx: TransactionContext
  ): Promise<WorkspaceConnectionDescriptor> {
    const current = await this.latestEntity(tenantId, workspaceId, kind, tx);
    const secretEncrypted = input.secret ? this.secrets.encrypt(input.secret) : undefined;
    if (current) {
      // New credentials or configuration re-enable a connection that was marked invalid.
      current.update({
        displayName: input.displayName,
        config: input.config,
        status: "active",
        secretEncrypted,
      });
      await this.repository.update(current, tx);
      return describe(current);
    }
    const now = new Date();
    const created = new IntegrationConnectionEntity({
      id: randomUUID(),
      tenantId,
      workspaceId,
      kind,
      authMethod: input.authMethod,
      status: "active",
      displayName: input.displayName,
      config: input.config,
      secretEncrypted: secretEncrypted ?? null,
      createdAt: now,
      updatedAt: now,
    });
    await this.repository.create(created, tx);
    return describe(created);
  }

  async setStatus(
    tenantId: string,
    workspaceId: string,
    connectionId: string,
    status: IntegrationConnectionStatus,
    tx: TransactionContext
  ): Promise<void> {
    await this.repository.updateWorkspaceStatus(tenantId, workspaceId, connectionId, status, tx);
  }

  async secret(
    tenantId: string,
    workspaceId: string,
    connectionId: string
  ): Promise<string | null> {
    const encrypted = (await this.owned(tenantId, workspaceId, connectionId))?.toObject()
      .secretEncrypted;
    return encrypted ? this.secrets.decrypt(encrypted) : null;
  }

  private async owned(
    tenantId: string,
    workspaceId: string,
    connectionId: string,
    tx?: TransactionContext
  ) {
    const connection = await this.repository.findById(tenantId, connectionId, tx);
    return connection && connection.toObject().workspaceId === workspaceId ? connection : null;
  }

  private async latestEntity(
    tenantId: string,
    workspaceId: string,
    kind: IntegrationKind,
    tx: TransactionContext
  ) {
    const descriptor = await this.latest(tenantId, workspaceId, kind, tx);
    return descriptor ? this.owned(tenantId, workspaceId, descriptor.id, tx) : null;
  }
}

function describe(entity: IntegrationConnectionEntity): WorkspaceConnectionDescriptor {
  const value = entity.toObject();
  return {
    id: value.id,
    kind: value.kind,
    status: value.status,
    displayName: value.displayName ?? null,
    config: value.config,
    hasSecret: Boolean(value.secretEncrypted),
    updatedAt: value.updatedAt.toISOString(),
  };
}
