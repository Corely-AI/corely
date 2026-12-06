import type { TransactionContext } from "@corely/kernel";
import type { ClockifyRegion } from "@corely/contracts";

export interface ClockifyConnection {
  id: string;
  status: "active" | "invalid" | "disabled";
  displayName: string | null;
  clockifyWorkspaceId: string;
  region: ClockifyRegion;
  hasSecret: boolean;
  updatedAt: string;
  generation: string;
}

/** Time's view of its Clockify workspace connection, held by Integrations. */
export interface TimeSourceConnectionPort {
  get(
    tenantId: string,
    workspaceId: string,
    tx?: TransactionContext
  ): Promise<ClockifyConnection | null>;
  save(
    tenantId: string,
    workspaceId: string,
    input: {
      displayName: string | null;
      clockifyWorkspaceId: string;
      region: ClockifyRegion;
      apiKey?: string;
    },
    tx: TransactionContext
  ): Promise<ClockifyConnection>;
  markInvalid(
    tenantId: string,
    workspaceId: string,
    connectionId: string,
    tx: TransactionContext
  ): Promise<void>;
  getWithKey(
    tenantId: string,
    workspaceId: string
  ): Promise<{ connection: ClockifyConnection; apiKey: string | null } | null>;
}

export const TIME_SOURCE_CONNECTION = Symbol("TIME_SOURCE_CONNECTION");
