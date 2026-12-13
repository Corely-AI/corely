import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { createClaimsClient } from "./expense-claims-api";
import { claimErrorText, codeOf, statusOf, type ClaimsCopy } from "./claims-copy";

/** Tenant, workspace and user scope. Claims are private, so cached data never crosses it. */
export function useClaimsScope() {
  const { activeWorkspaceId, isInitialLoading } = useWorkspace();
  const { user } = useAuth();
  const client = useMemo(
    () => (activeWorkspaceId && user?.userId ? createClaimsClient(activeWorkspaceId) : null),
    [activeWorkspaceId, user?.userId]
  );
  return {
    client,
    loading: isInitialLoading,
    queryKey: ["expense-claims", user?.activeTenantId, activeWorkspaceId, user?.userId] as const,
  };
}

export const retryOutage = (count: number, error: unknown) => statusOf(error) >= 500 && count < 1;

/**
 * Runs one claim command at a time. The request identity is kept until the command succeeds, so a
 * retry after a lost response replays the first result instead of applying the change twice.
 */
export function useClaimCommands(scopeKey: readonly unknown[], copy: ClaimsCopy) {
  const queryClient = useQueryClient();
  const keys = useRef(new Map<string, string>());
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ text: string; stale: boolean } | null>(null);
  const [notice, setNotice] = useState("");

  async function withKey<T>(signature: unknown[], work: (key: string) => Promise<T>) {
    const id = JSON.stringify(signature);
    const key = keys.current.get(id) ?? crypto.randomUUID();
    keys.current.set(id, key);
    const result = await work(key);
    keys.current.delete(id);
    return result;
  }

  async function run(work: () => Promise<string>, describe = claimErrorText) {
    if (busy.current) {
      return false;
    }
    busy.current = true;
    setPending(true);
    setError(null);
    setNotice("");
    try {
      setNotice(await work());
      return true;
    } catch (failure) {
      setError({
        text: describe(failure, copy),
        stale: statusOf(failure) === 409 && !codeOf(failure),
      });
      return false;
    } finally {
      busy.current = false;
      setPending(false);
      void queryClient.invalidateQueries({ queryKey: [...scopeKey, "list"] });
    }
  }

  return {
    pending,
    error,
    notice,
    withKey,
    run,
    fail: (text: string) => {
      setNotice("");
      setError({ text, stale: false });
    },
    notify: (text: string) => {
      setError(null);
      setNotice(text);
    },
    reset: () => {
      setNotice("");
      setError(null);
    },
  };
}

export type ClaimCommands = ReturnType<typeof useClaimCommands>;
