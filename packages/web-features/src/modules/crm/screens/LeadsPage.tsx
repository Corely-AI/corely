import { CrmExportDialog } from "../components/crm-export-dialog";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { LeadStatusSchema, type LeadDto, type LeadStatus } from "@corely/contracts";
import { normalizeError } from "@corely/api-client";
import { ImportError, ImportSelect, useImportRequestKey } from "../components/crm-import-ui";
import { useCrmSearchScope } from "../hooks/use-crm-favorites";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Briefcase, KanbanSquare, LayoutList, UserPlus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button, Card, CardContent, LoadingSkeleton } from "@corely/ui";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { EmptyState } from "@corely/web-shared/shared/components/EmptyState";
import { LeadCard } from "../components/LeadCard";
import {
  activeLeadStatuses,
  restoreLeadActionFocus,
  type LeadMove,
} from "../components/lead-board";
import { hasPermission } from "@corely/web-shared/shared/lib/permissions";
import { useCrmIdentityContext } from "../hooks/use-crm-identities";

import { LeadBoardReplyPreview } from "../components/lead-board-reply-preview";
import { LeadBoardEmail } from "../components/lead-board-email";
import { LeadConversionDialog } from "../components/lead-conversion-dialog";
import { CrmOutreachFollowUp } from "../components/crm-outreach-follow-up";
import { LeadBoardFollowUps } from "../components/lead-board-follow-ups";
import { workspacesApi } from "@corely/web-shared/shared/workspaces/workspaces-api";

const BOARD_REFRESH_MS = 30_000;

export default function LeadsPage() {
  const uiCopy = useUiCopy("ui.crm-leadspage");
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { key, permissions, activeWorkspaceId } = useCrmSearchScope();
  const identity = useCrmIdentityContext();
  const client = useQueryClient();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const latestFilters = useRef(params);
  useLayoutEffect(() => {
    latestFilters.current = params;
  }, [params]);
  const view = params.get("view") === "board" ? "board" : "list";
  const showClosed = params.get("closed") === "1";
  const canManage = hasPermission(permissions.data?.permissions, "crm.deals.manage");
  function updateFilters(changes: Record<string, string>) {
    const next = new URLSearchParams(latestFilters.current);
    for (const [name, value] of Object.entries(changes)) {
      if (value) {
        next.set(name, value);
      } else {
        next.delete(name);
      }
    }
    latestFilters.current = next;
    setParams(next);
  }
  function setOption(name: string, value: string) {
    updateFilters({ [name]: value });
  }

  const activityRead = hasPermission(permissions.data?.permissions, "crm.activities.read");
  const mailRead = hasPermission(permissions.data?.permissions, "crm.mail.read");
  const grants = permissions.data?.permissions;
  const canLogActivity = ["crm.deals.read", "crm.activities.manage"].every((permission) =>
    hasPermission(grants, permission)
  );
  const canReadParty = hasPermission(grants, "party.customers.read");
  const canConvert = canManage && canReadParty;
  const canEmail =
    canLogActivity && activityRead && canReadParty && hasPermission(grants, "crm.mail.send");
  const canReadReplies =
    canReadParty && activityRead && mailRead && hasPermission(grants, "crm.deals.read");
  const replySettings = useQuery({
    queryKey: key("lead-reply-settings"),
    queryFn: () => crmApi.getCrmAiSettings(),
    enabled: view === "board" && canReadReplies,
    refetchOnWindowFocus: "always",
    meta: { persist: false },
  });
  const canPreviewReply =
    canReadReplies && !replySettings.isError && !!replySettings.data?.leadReplyAssistEnabled;
  const [action, setAction] = useState<{
    kind: "email" | "call" | "follow-up" | "convert" | "reply-preview";
    lead: LeadDto;
    scope: string;
  }>();
  const scope = JSON.stringify(key());
  const activityRequestKeys = useImportRequestKey();
  const allowedActions = {
    convert: canConvert,
    email: canEmail,
    call: canLogActivity,
    "follow-up": canLogActivity,
    "reply-preview": canPreviewReply,
  };
  const activeAction =
    view === "board" && action?.scope === scope && allowedActions[action.kind] ? action : undefined;
  useEffect(() => {
    if (action && !activeAction) {
      setAction(undefined);
    }
  }, [action, activeAction]);
  const signals = useQuery({
    queryKey: key("lead-board-signals", mailRead),
    queryFn: () => crmApi.getLeadBoardSignals(),
    enabled: view === "board" && activityRead,
    staleTime: 0,
    refetchInterval: BOARD_REFRESH_MS,
    refetchOnWindowFocus: true,
    meta: { persist: false },
  });
  const repliedLeadIds = new Set(
    (signals.isError ? [] : (signals.data?.outreach ?? [])).flatMap((signal) =>
      signal.kind === "reply" ? [signal.leadId] : []
    )
  );
  const members = useQuery({
    queryKey: key("lead-board-owners"),
    queryFn: () => workspacesApi.listMembers(activeWorkspaceId ?? ""),
    enabled: view === "board" && !!activeWorkspaceId,
    retry: false,
    meta: { persist: false },
  });
  const [status, setStatus] = useState<LeadStatus>();

  const filter = view === "list" ? status : undefined;
  const listKey = key("leads", filter);
  const {
    data: leads,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: listKey,
    queryFn: () => crmApi.listLeads({ status: filter }),
    ...(view === "board" && { refetchInterval: BOARD_REFRESH_MS, refetchOnWindowFocus: true }),
    meta: { persist: false },
  });

  const move = useMutation({
    mutationFn: ({ id, ...input }: LeadMove) => crmApi.updateLeadStatus(id, input),
    onMutate: async ({ id, status: target, expectedStatus }) => {
      await client.cancelQueries({ queryKey: listKey, exact: true });
      const previous = client.getQueryData<LeadDto[]>(listKey);
      client.setQueryData<LeadDto[]>(listKey, (items) =>
        items?.map((lead) =>
          lead.id === id && lead.status === expectedStatus ? { ...lead, status: target } : lead
        )
      );
      return {
        listKey,
        previous,
        prefix: key("leads"),
        detailKey: identity.key("lead", id),
        signalsKey: key("lead-board-signals"),
      };
    },
    onError: (_error, _input, context) => {
      if (context?.previous) {
        client.setQueryData(context.listKey, context.previous);
      }
    },
    onSettled: async (_result, _error, _input, context) => {
      if (!context) {
        return;
      }
      await Promise.all([
        client.invalidateQueries({ queryKey: context.prefix }),
        client.invalidateQueries({ queryKey: context.detailKey }),
        client.invalidateQueries({ queryKey: context.signalsKey }),
      ]);
    },
  });
  const leadList = leads ?? [];

  return (
    <div className="p-6 lg:p-8 space-y-6 animate-fade-in" data-testid="crm-leads-page">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-h1 text-foreground" data-testid="crm-leads-header" tabIndex={-1}>
          {uiCopy("leads")}
        </h1>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex gap-1" role="group" aria-label={t("ui.crm-dealspage.view-mode")}>
            <Button
              type="button"
              variant={view === "list" ? "secondary" : "ghost"}
              aria-pressed={view === "list"}
              onClick={() => view !== "list" && setOption("view", "list")}
            >
              <LayoutList className="size-4" aria-hidden="true" />
              {t("ui.crm-dealspage.list")}
            </Button>
            <Button
              type="button"
              variant={view === "board" ? "secondary" : "ghost"}
              aria-pressed={view === "board"}
              onClick={() => view !== "board" && setOption("view", "board")}
            >
              <KanbanSquare className="size-4" aria-hidden="true" />
              {t("ui.crm-dealspage.board")}
            </Button>
          </div>
          <CrmExportDialog
            source={{
              object: "LEADS",
              filter: view === "board" ? { includeClosed: showClosed } : { status: filter },
            }}
          />
          <Button
            variant="accent"
            onClick={() => navigate({ pathname: "/crm/leads/new", search: location.search })}
            data-testid="crm-leads-create"
          >
            <UserPlus className="h-4 w-4" />
            {uiCopy("new-lead")}
          </Button>
        </div>
      </div>

      {view === "list" ? (
        <div className="max-w-64">
          <ImportSelect
            id="lead-status-filter"
            label={t("crm.outreach.leadStatus")}
            value={status ?? "ALL"}
            options={[
              { value: "ALL", label: t("crm.timeline.filters.all") },
              ...LeadStatusSchema.options.map((value) => ({
                value,
                label: t("crm.outreach.status." + value),
              })),
            ]}
            onChange={(value) =>
              setStatus(value === "ALL" ? undefined : LeadStatusSchema.parse(value))
            }
          />
        </div>
      ) : (
        <label className="inline-flex min-h-10 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={showClosed}
            onChange={(event) => setOption("closed", event.target.checked ? "1" : "")}
          />
          {t("ui.crm-lead-board.showClosed")}
        </label>
      )}
      {activeAction?.kind === "email" && (
        <LeadBoardEmail lead={activeAction.lead} onClose={() => setAction(undefined)} />
      )}
      {activeAction?.kind === "reply-preview" && (
        <LeadBoardReplyPreview
          leadId={activeAction.lead.id}
          boardSearch={location.search}
          canReply={canEmail}
          onClose={() => setAction(undefined)}
        />
      )}
      {activeAction?.kind === "convert" && (
        <LeadConversionDialog
          lead={activeAction.lead}
          onClose={() => setAction(undefined)}
          restoreFocus={(converted) =>
            restoreLeadActionFocus(converted ? undefined : activeAction.lead.id, "convert")
          }
        />
      )}
      {(activeAction?.kind === "call" || activeAction?.kind === "follow-up") && (
        <CrmOutreachFollowUp
          call={activeAction.kind === "call"}
          target={{ type: "lead", id: activeAction.lead.id }}
          personId={canReadParty ? activeAction.lead.personId : null}
          onClose={() => setAction(undefined)}
          requestKeys={activityRequestKeys}
          requestScope={scope}
          restoreFocus={() => restoreLeadActionFocus(activeAction.lead.id, activeAction.kind)}
        />
      )}
      {move.isError && (
        <ImportError
          error={move.error}
          detail={
            normalizeError(move.error).status === 409
              ? t("ui.crm-lead-board.statusChanged")
              : undefined
          }
        />
      )}
      {isError && leads && <ImportError error={error} retry={() => void refetch()} />}
      <p role="status" className="sr-only">
        {move.isSuccess &&
          t("ui.crm-lead-board.moved", {
            status: t("crm.outreach.status." + move.variables.status),
          })}
      </p>
      {isLoading && view === "board" ? (
        <LoadingSkeleton label={t("common.loading")}>
          <div className="flex gap-3 overflow-hidden p-1 pb-4 motion-safe:animate-pulse">
            {activeLeadStatuses.map((status) => (
              <div
                key={status}
                className="h-56 w-64 shrink-0 space-y-3 rounded-lg border border-border bg-muted/40 p-3"
              >
                <div className="h-4 w-24 rounded bg-muted" />
                <div className="h-36 rounded-lg bg-muted" />
              </div>
            ))}
          </div>
        </LoadingSkeleton>
      ) : isLoading ? (
        <LoadingSkeleton variant="cards" label={t("common.loading")} />
      ) : isError && !leads ? (
        <ImportError error={error} retry={() => void refetch()} />
      ) : view === "board" ? (
        <LeadBoardFollowUps
          signals={!activityRead || signals.isError ? undefined : signals.data}
          signalsState={
            permissions.isPending || (activityRead && signals.isPending)
              ? "loading"
              : !activityRead
                ? "unavailable"
                : signals.isError
                  ? "error"
                  : "ready"
          }
          canReadMail={mailRead}
          retrySignals={() => void signals.refetch()}
          ownerNames={
            new Map(
              members.data?.members.flatMap((member) =>
                member.name ? [[member.userId, member.name] as const] : []
              )
            )
          }
          params={params}
          updateFilters={updateFilters}
          leads={leadList}
          showClosed={showClosed}
          renderActions={(lead) => {
            const showActivity = canLogActivity && lead.status !== "DISQUALIFIED";
            const showReplyPreview =
              canPreviewReply &&
              lead.status !== "NEW" &&
              lead.status !== "DISQUALIFIED" &&
              repliedLeadIds.has(lead.id);
            if (
              lead.status === "CONVERTED" ||
              (!canConvert && !showActivity && !showReplyPreview)
            ) {
              return null;
            }
            return (
              <div id={`crm-lead-actions-${lead.id}`} className="flex flex-wrap gap-2">
                {showActivity && canEmail && (lead.email || lead.personId) && (
                  <Button
                    size="sm"
                    variant="outline"
                    type="button"
                    data-lead-action="email"
                    onClick={() => setAction({ kind: "email", lead, scope })}
                  >
                    {t("ui.crm-lead-board.emailAction")}
                  </Button>
                )}
                {showActivity && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      type="button"
                      data-lead-action="call"
                      onClick={() => setAction({ kind: "call", lead, scope })}
                    >
                      {t("ui.crm-lead-board.logCall")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      type="button"
                      data-lead-action="follow-up"
                      onClick={() => setAction({ kind: "follow-up", lead, scope })}
                    >
                      {t("crm.outreach.followUp")}
                    </Button>
                  </>
                )}
                {showReplyPreview && (
                  <Button
                    size="sm"
                    variant="outline"
                    type="button"
                    data-lead-action="reply-preview"
                    onClick={() => setAction({ kind: "reply-preview", lead, scope })}
                  >
                    {t("crm.leadReply.action")}
                  </Button>
                )}
                {canConvert && (
                  <Button
                    size="sm"
                    variant="outline"
                    type="button"
                    data-lead-action="convert"
                    onClick={() => setAction({ kind: "convert", lead, scope })}
                  >
                    {t("crm.conversion.title")}
                  </Button>
                )}
              </div>
            );
          }}
          canMove={canManage && !move.isPending}
          onMove={move.mutate}
          search={location.search}
        />
      ) : leadList.length === 0 ? (
        <Card data-testid="crm-leads-empty">
          <CardContent className="p-0">
            <EmptyState
              icon={Briefcase}
              title={uiCopy("no-leads-found")}
              description={uiCopy("create-a-new-lead")}
            />
          </CardContent>
        </Card>
      ) : (
        <div
          className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"
          data-testid="crm-leads-list"
        >
          {leadList.map((lead) => (
            <LeadCard
              key={lead.id}
              lead={lead}
              onClick={() =>
                navigate({ pathname: `/crm/leads/${lead.id}`, search: location.search })
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}
