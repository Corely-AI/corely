import {
  BudgetPlanSchema,
  BudgetPlansSchema,
  BudgetVarianceSchema,
  BudgetVersionSchema,
} from "@corely/contracts";
import type { BudgetDraft, BudgetPublish } from "@corely/contracts";
import { useMemo } from "react";
import { apiClient } from "@corely/web-shared/lib/api-client";

export function useBudgetApi(workspaceId: string) {
  return useMemo(() => {
    const request = (
      path: string,
      init?: RequestInit,
      signal?: AbortSignal,
      idempotencyKey?: string
    ) =>
      apiClient.request<unknown>(
        `/budgets/plans${path}`,
        { ...init, headers: { "X-Workspace-Id": workspaceId, ...init?.headers } },
        { workspaceScope: "none", signal, idempotencyKey }
      );
    return {
      variance: async (month: string, signal: AbortSignal) =>
        BudgetVarianceSchema.parse(
          await request(`/${encodeURIComponent(month)}/variance`, undefined, signal)
        ),
      list: async (signal: AbortSignal) =>
        BudgetPlansSchema.parse(await request("", undefined, signal)),
      detail: async (month: string, signal: AbortSignal) =>
        BudgetPlanSchema.parse(await request(`/${encodeURIComponent(month)}`, undefined, signal)),
      write: async (
        month: string,
        action: "draft" | "publish",
        input: BudgetDraft | BudgetPublish,
        key: string
      ) =>
        BudgetVersionSchema.parse(
          await request(
            `/${encodeURIComponent(month)}/${action}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(input),
            },
            undefined,
            key
          )
        ),
    };
  }, [workspaceId]);
}
