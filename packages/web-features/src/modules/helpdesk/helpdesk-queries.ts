import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  SUPPORT_REPORT_MAX_DAYS,
  supportReportDays,
  type SupportTicketDetail,
} from "@corely/contracts";
import type { HelpdeskClient, SupportTicketListFilters } from "./helpdesk-client";
import { helpdeskErrorKind, type HelpdeskErrorKind, type SupportMember } from "./helpdesk-copy";

/** `scope` identifies tenant, workspace and user so no other account's tickets are reused. */
export const helpdeskKeys = {
  all: (scope: string) => ["helpdesk", scope] as const,
  lists: (scope: string) => ["helpdesk", scope, "list"] as const,
  list: (scope: string, filters: SupportTicketListFilters) =>
    ["helpdesk", scope, "list", filters] as const,
  detail: (scope: string, id: string) => ["helpdesk", scope, "detail", id] as const,
  members: (scope: string) => ["helpdesk", scope, "members"] as const,
  settings: (scope: string) => ["helpdesk", scope, "settings"] as const,
  report: (scope: string, from: string, to: string) =>
    ["helpdesk", scope, "report", from, to] as const,
};

// Tickets hold private workplace detail: never persist them and always ask the server.
const privateQuery = { meta: { persist: false }, staleTime: 0, gcTime: 0, retry: false } as const;

export function useSupportTicketList(
  client: HelpdeskClient,
  scope: string,
  filters: SupportTicketListFilters
) {
  return useQuery({
    ...privateQuery,
    queryKey: helpdeskKeys.list(scope, filters),
    queryFn: ({ signal }) => client.list(filters, signal),
  });
}

export function useSupportTicket(client: HelpdeskClient, scope: string, id: string) {
  return useQuery({
    ...privateQuery,
    queryKey: helpdeskKeys.detail(scope, id),
    queryFn: ({ signal }) => client.detail(id, signal),
    enabled: Boolean(id),
  });
}

export function useSupportMembers(
  scope: string,
  loadMembers: (() => Promise<SupportMember[]>) | undefined,
  enabled: boolean
) {
  return useQuery({
    ...privateQuery,
    queryKey: helpdeskKeys.members(scope),
    queryFn: () => (loadMembers ? loadMembers() : Promise.resolve([])),
    enabled: enabled && Boolean(loadMembers),
  });
}

export function useSupportSettings(client: HelpdeskClient, scope: string) {
  return useQuery({
    ...privateQuery,
    queryKey: helpdeskKeys.settings(scope),
    queryFn: ({ signal }) => client.settings(signal),
  });
}

export function useSupportReport(client: HelpdeskClient, scope: string, from: string, to: string) {
  const days = supportReportDays(from, to);
  return useQuery({
    ...privateQuery,
    queryKey: helpdeskKeys.report(scope, from, to),
    queryFn: ({ signal }) => client.report(from, to, signal),
    enabled: days >= 1 && days <= SUPPORT_REPORT_MAX_DAYS,
  });
}

export type TicketActionResult = "ok" | HelpdeskErrorKind;
export type PerformTicketAction = (
  run: () => Promise<SupportTicketDetail>
) => Promise<TicketActionResult>;

/**
 * Runs ticket commands one at a time. A successful command replaces the cached ticket; a stale
 * version reloads it and raises `stale` so the page can say so without dropping typed text.
 */
export function useTicketActions(client: HelpdeskClient, scope: string, id: string) {
  const queryClient = useQueryClient();
  const [stale, setStale] = useState(false);
  const mutation = useMutation({
    mutationFn: (run: () => Promise<SupportTicketDetail>) => run(),
    meta: { persist: false },
    networkMode: "always",
  });
  const perform: PerformTicketAction = async (run) => {
    try {
      const detail = await mutation.mutateAsync(run);
      const detailKey = helpdeskKeys.detail(scope, id);
      await queryClient.cancelQueries({ queryKey: detailKey, exact: true });
      setStale(false);
      queryClient.setQueryData(detailKey, detail);
      void queryClient.invalidateQueries({ queryKey: helpdeskKeys.lists(scope) });
      return "ok";
    } catch (error: unknown) {
      const kind = helpdeskErrorKind(error);
      if (kind === "stale" || kind === "transition" || kind === "closed") {
        setStale(kind === "stale");
        void queryClient.invalidateQueries({ queryKey: helpdeskKeys.detail(scope, id) });
      }
      if (kind === "denied" || kind === "notFound") {
        void queryClient.invalidateQueries({ queryKey: helpdeskKeys.detail(scope, id) });
      }
      return kind;
    }
  };
  return { perform, busy: mutation.isPending, stale, clearStale: () => setStale(false) };
}
