import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { TransactionContext } from "@corely/kernel";
import { ClockifyRegionSchema } from "@corely/contracts";
import {
  WorkspaceIntegrationConnections,
  type WorkspaceConnectionDescriptor,
} from "../../integrations/public";
import type {
  ClockifyConnection,
  TimeSourceConnectionPort,
} from "../application/ports/time-source-connection.port";

/** Stores the Clockify connection and its encrypted API key through the Integrations interface. */
@Injectable()
export class IntegrationsTimeConnectionAdapter implements TimeSourceConnectionPort {
  constructor(private readonly connections: WorkspaceIntegrationConnections) {}

  async get(tenantId: string, workspaceId: string, tx?: TransactionContext) {
    const descriptor = await this.connections.latest(tenantId, workspaceId, "clockify", tx);
    return descriptor ? toConnection(descriptor) : null;
  }

  async save(
    tenantId: string,
    workspaceId: string,
    input: Parameters<TimeSourceConnectionPort["save"]>[2],
    tx: TransactionContext
  ) {
    const descriptor = await this.connections.save(
      tenantId,
      workspaceId,
      "clockify",
      {
        authMethod: "api_key",
        displayName: input.displayName,
        config: {
          clockifyWorkspaceId: input.clockifyWorkspaceId,
          region: input.region,
          generation: randomUUID(),
        },
        ...(input.apiKey ? { secret: input.apiKey } : {}),
      },
      tx
    );
    return toConnection(descriptor);
  }

  async markInvalid(
    tenantId: string,
    workspaceId: string,
    connectionId: string,
    tx: TransactionContext
  ) {
    await this.connections.setStatus(tenantId, workspaceId, connectionId, "invalid", tx);
  }

  async getWithKey(tenantId: string, workspaceId: string) {
    const result = await this.connections.latestWithSecret(tenantId, workspaceId, "clockify");
    return result ? { connection: toConnection(result.descriptor), apiKey: result.secret } : null;
  }
}

function toConnection(descriptor: WorkspaceConnectionDescriptor): ClockifyConnection {
  const region = ClockifyRegionSchema.safeParse(descriptor.config.region);
  const workspace = descriptor.config.clockifyWorkspaceId;
  return {
    id: descriptor.id,
    status: descriptor.status,
    displayName: descriptor.displayName,
    clockifyWorkspaceId: typeof workspace === "string" ? workspace : "",
    region: region.success ? region.data : "global",
    hasSecret: descriptor.hasSecret,
    updatedAt: descriptor.updatedAt,
    generation:
      typeof descriptor.config.generation === "string"
        ? descriptor.config.generation
        : descriptor.id,
  };
}
