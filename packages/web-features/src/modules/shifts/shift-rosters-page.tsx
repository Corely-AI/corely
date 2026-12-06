import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { createShiftsClient } from "./shifts-client";
import { createShiftsPublicationClient } from "./shifts-publication-client";
import { createShiftsCoverageClient } from "./coverage-client";
import { RosterDetail } from "./roster-detail";
import { RosterList } from "./roster-list";

/** Routed entry for `/shifts/rosters` and `/shifts/rosters/:periodId`. */
export function ShiftRostersPage({ view }: { view: "list" | "detail" }) {
  const { activeWorkspaceId } = useWorkspace();
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const { periodId = "" } = useParams();
  const locale = i18n.language.split("-")[0];
  const client = useMemo(
    () => createShiftsClient(apiClient, activeWorkspaceId ?? ""),
    [activeWorkspaceId]
  );
  const publication = useMemo(
    () => createShiftsPublicationClient(apiClient, activeWorkspaceId ?? ""),
    [activeWorkspaceId]
  );
  const coverageClient = useMemo(
    () => createShiftsCoverageClient(apiClient, activeWorkspaceId ?? ""),
    [activeWorkspaceId]
  );
  // Re-mount on identity/workspace change so no previous workspace's roster stays visible.
  const scopeKey = JSON.stringify([user?.userId, user?.activeTenantId, activeWorkspaceId]);
  return view === "detail" ? (
    <RosterDetail
      key={`${scopeKey}:${periodId}`}
      client={client}
      coverageClient={coverageClient}
      periodId={periodId}
      locale={locale}
      publication={publication}
    />
  ) : (
    <RosterList key={scopeKey} client={client} locale={locale} retryScope={scopeKey} />
  );
}
