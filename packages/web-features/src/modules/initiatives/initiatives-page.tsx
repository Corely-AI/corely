import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspaceConfig } from "@corely/web-shared/shared/workspaces/workspace-config-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { InitiativeCreate } from "./initiative-create";
import { InitiativeDetail } from "./initiative-detail";
import { InitiativeList } from "./initiative-list";
import { createInitiativesClient } from "./initiatives-client";

/** Routed entry for the initiative register. */
export function InitiativesPage({ view }: { view: "list" | "create" | "detail" }) {
  const { activeWorkspaceId } = useWorkspace();
  const { hasCapability } = useWorkspaceConfig();
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const { initiativeId = "" } = useParams();
  // With its region, which date formats depend on; the copy resolves its own language.
  const locale = i18n.language;
  const client = useMemo(
    () => createInitiativesClient(apiClient, activeWorkspaceId ?? ""),
    [activeWorkspaceId]
  );
  // Re-mount on identity/workspace change so no previous workspace's records stay visible.
  const scopeKey = JSON.stringify([user?.userId, user?.activeTenantId, activeWorkspaceId]);
  if (view === "detail") {
    return (
      <InitiativeDetail
        key={`${scopeKey}:${initiativeId}`}
        client={client}
        initiativeId={initiativeId}
        locale={locale}
        currentUserId={user?.userId}
        canDraft={hasCapability("ai.copilot")}
      />
    );
  }
  return view === "create" ? (
    <InitiativeCreate key={scopeKey} client={client} locale={locale} />
  ) : (
    <InitiativeList key={scopeKey} client={client} locale={locale} />
  );
}
