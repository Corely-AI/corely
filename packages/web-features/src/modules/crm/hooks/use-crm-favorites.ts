import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { CrmNavigationTargetSchema, type CrmNavigationTarget } from "@corely/contracts";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { withWorkspace } from "@corely/web-shared/shared/workspaces/workspace-query-keys";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { crmSearchApi } from "@corely/web-shared/lib/crm-search-api";
export const crmTargetKey = (target: CrmNavigationTarget) =>
  JSON.stringify(CrmNavigationTargetSchema.parse(target));
export function useCrmSearchScope() {
  const { user } = useAuth();
  const { activeWorkspaceId } = useWorkspace();
  const permissions = useEffectivePermissions();
  return {
    permissions,
    activeWorkspaceId,
    read: hasPermission(permissions.data?.permissions, "crm.deals.read"),
    key: (...parts: readonly unknown[]) =>
      withWorkspace(["crm-navigation", user?.userId, ...parts], activeWorkspaceId),
  };
}
export function useCrmFavorites() {
  const scope = useCrmSearchScope();
  const key = scope.key("favorites");
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => crmSearchApi.favorites(signal),
    enabled: scope.read,
    meta: { persist: false },
  });
  return { ...scope, query, favoritesKey: key };
}
export function useCrmFavoriteMutation() {
  const scope = useCrmSearchScope();
  const favoritesKey = scope.key("favorites");
  const client = useQueryClient();
  const pending = useRef(new Map<string, string>());
  const signal = useCrmScopeSignal();
  return useMutation({
    mutationFn: async ({
      action,
      target,
    }: {
      action: "add" | "remove";
      target: CrmNavigationTarget;
    }) => {
      const signature = JSON.stringify([favoritesKey, action, crmTargetKey(target)]);
      let key = pending.current.get(signature);
      if (!key) {
        key = crypto.randomUUID();
        pending.current.set(signature, key);
      }
      const result = await crmSearchApi.favorite(action, target, key, signal());
      pending.current.delete(signature);
      return result;
    },
    onSuccess: (result) => client.setQueryData(favoritesKey, result),
    onError: () => {
      void client.invalidateQueries({ queryKey: favoritesKey });
    },
  });
}
export function useCrmScopeSignal() {
  const { key } = useCrmSearchScope();
  const scope = JSON.stringify(key());
  const active = useRef({ scope, controller: new AbortController() });
  useEffect(() => {
    const next = { scope, controller: new AbortController() };
    active.current = next;
    return () => next.controller.abort();
  }, [scope]);
  return () => {
    if (active.current.scope !== scope || active.current.controller.signal.aborted) {
      throw new DOMException("Workspace changed", "AbortError");
    }
    return active.current.controller.signal;
  };
}
export function useCrmOpenRecord() {
  const { key } = useCrmSearchScope();
  const scope = JSON.stringify(key());
  const current = useRef(scope);
  current.current = scope;
  const navigate = useNavigate();
  const alive = useRef(true);
  const signal = useCrmScopeSignal();
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  return useMutation({
    mutationFn: (target: CrmNavigationTarget) => crmSearchApi.resolve(target, signal()),
    onMutate: () => ({ scope }),
    onSuccess: (record, _target, context) => {
      if (alive.current && current.current === context?.scope) {
        navigate(record.href);
      }
    },
  });
}
