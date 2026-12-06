import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { MyShifts } from "./my-shifts";
import { createShiftsPublicationClient } from "./shifts-publication-client";

/** Routed entry for `/shifts/me` (staff self-service). */
export function MyShiftsPage() {
  const { activeWorkspaceId } = useWorkspace();
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const locale = i18n.language.split("-")[0];
  const client = useMemo(
    () => createShiftsPublicationClient(apiClient, activeWorkspaceId ?? ""),
    [activeWorkspaceId]
  );
  // Re-mount on identity/workspace change so no previous account's schedule stays visible.
  const scopeKey = JSON.stringify([user?.userId, user?.activeTenantId, activeWorkspaceId]);
  return <MyShifts key={scopeKey} client={client} locale={locale} />;
}
