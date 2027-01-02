import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { DecisionSearch } from "./decision-search";
import { MeetingCreate } from "./meeting-create";
import { MeetingDetail } from "./meeting-detail";
import { MeetingList } from "./meeting-list";
import { createTeamMeetingsClient } from "./team-meetings-client";

/**
 * Routed entry for internal meeting records: the list, a new meeting, one meeting and the
 * search over past decisions.
 */
export function TeamMeetingsPage({ view }: { view: "list" | "create" | "detail" | "decisions" }) {
  const { activeWorkspaceId } = useWorkspace();
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const { meetingId = "" } = useParams();
  const locale = i18n.language.split("-")[0];
  const client = useMemo(
    () => createTeamMeetingsClient(apiClient, activeWorkspaceId ?? ""),
    [activeWorkspaceId]
  );
  // Re-mount on identity/workspace change so no previous workspace's meetings stay visible.
  const scopeKey = JSON.stringify([user?.userId, user?.activeTenantId, activeWorkspaceId]);
  if (view === "detail") {
    return (
      <MeetingDetail
        key={`${scopeKey}:${meetingId}`}
        client={client}
        meetingId={meetingId}
        locale={locale}
      />
    );
  }
  if (view === "decisions") {
    return <DecisionSearch key={scopeKey} client={client} locale={locale} />;
  }
  return view === "create" ? (
    <MeetingCreate key={scopeKey} client={client} locale={locale} />
  ) : (
    <MeetingList key={scopeKey} client={client} locale={locale} />
  );
}
