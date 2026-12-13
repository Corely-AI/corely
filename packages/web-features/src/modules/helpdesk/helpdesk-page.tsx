import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { workspacesApi } from "@corely/web-shared/shared/workspaces/workspaces-api";
import { createHelpdeskClient } from "./helpdesk-client";
import type { SupportMember } from "./helpdesk-copy";
import { MyTickets } from "./my-tickets";
import { SupportQueue } from "./support-queue";
import { SupportReportView } from "./support-report";
import { TicketDetail } from "./ticket-detail";
import { TicketForm } from "./ticket-form";

export type HelpdeskView = "mine" | "new" | "detail" | "queue" | "report";

/** Routed entry for `/support/*`. Backend permissions and app enablement are enforced by the API. */
export function HelpdeskPage({ view }: { view: HelpdeskView }) {
  const { activeWorkspaceId } = useWorkspace();
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const { id = "" } = useParams();
  const locale = i18n.language.split("-")[0];
  const client = useMemo(
    () => createHelpdeskClient(apiClient, activeWorkspaceId ?? undefined),
    [activeWorkspaceId]
  );
  // Re-mount and re-key on identity/workspace change so no other account's tickets stay visible.
  const scope = JSON.stringify([user?.userId, user?.activeTenantId, activeWorkspaceId]);
  const loadMembers = useCallback(async (): Promise<SupportMember[]> => {
    if (!activeWorkspaceId) {
      return [];
    }
    const { members } = await workspacesApi.listMembers(activeWorkspaceId);
    return members
      .filter((member) => member.status === "ACTIVE")
      .map((member) => ({
        userId: member.userId,
        name: member.name || member.email || member.userId,
      }));
  }, [activeWorkspaceId]);
  const shared = { client, scope, locale };

  switch (view) {
    case "new":
      return <TicketForm key={scope} {...shared} />;
    case "detail":
      return (
        <TicketDetail
          key={`${scope}:${id}`}
          {...shared}
          ticketId={id}
          currentUserId={user?.userId}
          loadMembers={loadMembers}
        />
      );
    case "queue":
      return (
        <SupportQueue
          key={scope}
          {...shared}
          currentUserId={user?.userId}
          loadMembers={loadMembers}
        />
      );
    case "report":
      return <SupportReportView key={scope} {...shared} />;
    default:
      return <MyTickets key={scope} {...shared} />;
  }
}
