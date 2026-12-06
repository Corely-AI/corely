import { Injectable } from "@nestjs/common";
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

  async get(tenantId: string, workspaceId: string) {
    const descriptor = await this.connections.latest(tenantId, workspaceId, "clockify");
    return descriptor ? toConnection(descriptor) : null;
  }

  async save(
    tenantId: string,
    workspaceId: string,
    input: Parameters<TimeSourceConnectionPort["save"]>[2]
  ) {
    const descriptor = await this.connections.save(tenantId, workspaceId, "clockify", {
      authMethod: "api_key",
      displayName: input.displayName,
      config: { clockifyWorkspaceId: input.clockifyWorkspaceId, region: input.region },
      ...(input.apiKey ? { secret: input.apiKey } : {}),
    });
    return toConnection(descriptor);
  }

  async markInvalid(tenantId: string, workspaceId: string, connectionId: string) {
    await this.connections.setStatus(tenantId, workspaceId, connectionId, "invalid");
  }

  apiKey(tenantId: string, workspaceId: string, connectionId: string) {
    return this.connections.secret(tenantId, workspaceId, connectionId);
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
  };
}
