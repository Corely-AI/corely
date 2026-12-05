import type { ClockifyRegion } from "@corely/contracts";

export interface ClockifyConnection {
  id: string;
  status: "active" | "invalid" | "disabled";
  displayName: string | null;
  clockifyWorkspaceId: string;
  region: ClockifyRegion;
  hasSecret: boolean;
  updatedAt: string;
}

/** Time's view of its Clockify workspace connection, held by Integrations. */
export interface TimeSourceConnectionPort {
  get(tenantId: string, workspaceId: string): Promise<ClockifyConnection | null>;
  save(
    tenantId: string,
    workspaceId: string,
    input: {
      displayName: string | null;
      clockifyWorkspaceId: string;
      region: ClockifyRegion;
      apiKey?: string;
    }
  ): Promise<ClockifyConnection>;
  markInvalid(tenantId: string, workspaceId: string, connectionId: string): Promise<void>;
  apiKey(tenantId: string, workspaceId: string, connectionId: string): Promise<string | null>;
}

export const TIME_SOURCE_CONNECTION = Symbol("TIME_SOURCE_CONNECTION");
