import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { createLearningClient } from "./learning-client";
import { PathDetail } from "./path-detail";
import { PathCreate, PathEdit } from "./path-editor-pages";
import { PathList } from "./path-list";

/** Routed entry for training paths. */
export function TrainingPathsPage({ view }: { view: "list" | "create" | "detail" | "edit" }) {
  const { activeWorkspaceId } = useWorkspace();
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const { pathId = "" } = useParams();
  const locale = i18n.language.split("-")[0];
  const client = useMemo(
    () => createLearningClient(apiClient, activeWorkspaceId ?? ""),
    [activeWorkspaceId]
  );
  // Re-mount on identity/workspace change so no previous workspace's paths stay visible.
  const scopeKey = JSON.stringify([user?.userId, user?.activeTenantId, activeWorkspaceId]);
  if (view === "detail") {
    return (
      <PathDetail key={`${scopeKey}:${pathId}`} client={client} pathId={pathId} locale={locale} />
    );
  }
  if (view === "edit") {
    return (
      <PathEdit
        key={`${scopeKey}:${pathId}`}
        client={client}
        pathId={pathId}
        locale={locale}
        currentUserId={user?.userId}
      />
    );
  }
  return view === "create" ? (
    <PathCreate key={scopeKey} client={client} locale={locale} />
  ) : (
    <PathList key={scopeKey} client={client} locale={locale} />
  );
}
