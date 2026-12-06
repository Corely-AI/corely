import { useMemo, useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { TimeMonthSchema } from "@corely/contracts";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { createWorkingTimeClient } from "./working-time-api";

/** Workspace and user scope for Time queries; keys always include tenant, workspace and user. */
export function useWorkingTimeScope() {
  const { activeWorkspaceId, isInitialLoading } = useWorkspace();
  const { user } = useAuth();
  const client = useMemo(
    () => (activeWorkspaceId ? createWorkingTimeClient(activeWorkspaceId) : null),
    [activeWorkspaceId]
  );
  const requireClient = () => {
    if (!client) {
      throw new Error("No active workspace");
    }
    return client;
  };
  return {
    client,
    requireClient,
    loading: isInitialLoading,
    userId: user?.userId ?? null,
    queryKey: ["working-time", user?.activeTenantId, activeWorkspaceId, user?.userId] as const,
  };
}

/**
 * Command mutation that keeps one request identity per payload until it succeeds, so a retry
 * after a lost response replays instead of creating a second correction or sync.
 */
export function useTimeCommand<TInput, TResult>(
  run: (input: TInput, key: string) => Promise<TResult>,
  invalidate: readonly unknown[]
) {
  const pending = useRef(new Map<string, string>());
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: TInput) => {
      const fingerprint = JSON.stringify([invalidate, input]);
      const key = pending.current.get(fingerprint) ?? crypto.randomUUID();
      pending.current.set(fingerprint, key);
      const result = await run(input, key);
      if (pending.current.get(fingerprint) === key) {
        pending.current.delete(fingerprint);
      }
      return result;
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: invalidate }),
  });
}

/**
 * The month named in `?month=`, or undefined: then the API picks the current month in the
 * workspace time zone and the page shows the month it returns (not the browser's month).
 */
export function useRequestedMonth() {
  const [params, setParams] = useSearchParams();
  const requested = TimeMonthSchema.safeParse(params.get("month"));
  const setMonth = (value: string) => {
    const next = new URLSearchParams(params);
    next.set("month", value);
    setParams(next, { replace: true });
  };
  return { requested: requested.success ? requested.data : undefined, setMonth };
}
