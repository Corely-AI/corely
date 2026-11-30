import { FinanceMcpApprovalSchema, FinanceMcpToolDiscoverySchema } from "@corely/contracts";
import { apiClient } from "@corely/web-shared/lib/api-client";
import type { ZodType } from "zod";

const API_PATH = "/mcp-finance";
const REQUEST_TIMEOUT_MS = 15_000;

export function isFinanceMcpScopeError(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    (error.status === 401 || error.status === 403 || error.status === 404)
  );
}

export function isFinanceMcpConflict(error: unknown) {
  return typeof error === "object" && error !== null && "status" in error && error.status === 409;
}

export function createFinanceMcpClient(workspaceId: string) {
  async function request<Result>(
    path: string,
    schema: ZodType<Result>,
    signal: AbortSignal,
    method: "GET" | "POST" = "GET",
    payload?: unknown
  ): Promise<Result> {
    signal.throwIfAborted();
    const result = await apiClient.request<unknown>(
      API_PATH + path,
      {
        method,
        headers: {
          "X-Workspace-Id": workspaceId,
          ...(payload === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      },
      {
        workspaceScope: "none",
        signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      }
    );
    signal.throwIfAborted();
    return schema.parse(result);
  }

  return {
    discover(domain: "invoices" | "expenses", signal: AbortSignal) {
      return request("/tools/" + domain, FinanceMcpToolDiscoverySchema, signal);
    },
    tool<Result>(name: string, schema: ZodType<Result>, input: unknown, signal: AbortSignal) {
      return request("/tools/" + encodeURIComponent(name), schema, signal, "POST", input);
    },
    approval(id: string, signal: AbortSignal) {
      return request("/approvals/" + encodeURIComponent(id), FinanceMcpApprovalSchema, signal);
    },
    decide(id: string, decision: "confirm" | "cancel", signal: AbortSignal) {
      return request(
        "/approvals/" + encodeURIComponent(id) + "/" + decision,
        FinanceMcpApprovalSchema,
        signal,
        "POST"
      );
    },
  };
}
