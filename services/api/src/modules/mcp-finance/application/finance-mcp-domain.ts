import type { Env } from "@corely/config";
import type {
  FinanceMcpDomainName,
  FinanceMcpDraftOperation,
  FinanceMcpSavedDraft,
  RemoteMcpScope,
} from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import type { ZodType } from "zod";

export const FINANCE_MCP_DOMAINS = Symbol("FINANCE_MCP_DOMAINS");
export const FINANCE_MCP_APPROVAL_LOCK = Symbol("FINANCE_MCP_APPROVAL_LOCK");
export interface FinanceMcpLock {
  acquire(key: string, tx: TransactionContext): Promise<void>;
}

export type FinanceMcpMode = "read" | "write";
export type FinanceMcpActor = UseCaseContext & {
  tenantId: string;
  workspaceId: string;
  userId: string;
};
export type FinanceMcpCaller =
  | { transport: "browser" }
  | { transport: "remote"; grantId: string; scopes: readonly RemoteMcpScope[] };

export type FinanceMcpTool = {
  name: string;
  description: string;
  schema: ZodType<unknown>;
  operation?: FinanceMcpDraftOperation;
};

export type FinanceMcpCommand = {
  operation: FinanceMcpDraftOperation;
  input: Record<string, unknown>;
};

export interface FinanceMcpDomain {
  name: FinanceMcpDomainName;
  flags: Record<FinanceMcpMode, keyof Env>;
  epoch: keyof Env;
  scopes: Record<FinanceMcpMode, RemoteMcpScope>;
  tools: FinanceMcpTool[];
  authorize(mode: FinanceMcpMode, context: UseCaseContext, tx?: TransactionContext): Promise<void>;
  lookup(input: unknown, context: UseCaseContext): Promise<Record<string, unknown>>;
  prepare(
    command: FinanceMcpCommand,
    context: UseCaseContext
  ): Promise<{
    precondition?: string;
    preview?: Record<string, unknown>;
  }>;
  apply(
    command: FinanceMcpCommand,
    context: UseCaseContext,
    tx: TransactionContext,
    precondition?: string
  ): Promise<FinanceMcpSavedDraft>;
}
