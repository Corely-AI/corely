import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { createAssetsClient } from "./assets-client";
import { CustodyOverview } from "./custody-overview";
import { EquipmentCreate } from "./equipment-create";
import { EquipmentDetail } from "./equipment-detail";
import { EquipmentList } from "./equipment-list";
import { FollowUps } from "./follow-ups";
import { MyEquipment } from "./my-equipment";

/** Routed entry for the equipment register, the custody overview and own equipment. */
export function EquipmentPage({
  view,
}: {
  view: "list" | "create" | "detail" | "custody" | "followUps" | "mine";
}) {
  const { activeWorkspaceId } = useWorkspace();
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const { equipmentId = "" } = useParams();
  const locale = i18n.language.split("-")[0];
  const client = useMemo(
    () => createAssetsClient(apiClient, activeWorkspaceId ?? ""),
    [activeWorkspaceId]
  );
  // Re-mount on identity/workspace change so no previous workspace's equipment stays visible.
  const scopeKey = JSON.stringify([user?.userId, user?.activeTenantId, activeWorkspaceId]);
  if (view === "detail") {
    return (
      <EquipmentDetail
        key={`${scopeKey}:${equipmentId}`}
        client={client}
        equipmentId={equipmentId}
        locale={locale}
        currentUserId={user?.userId}
      />
    );
  }
  if (view === "custody") {
    return <CustodyOverview key={scopeKey} client={client} locale={locale} />;
  }
  if (view === "followUps") {
    return <FollowUps key={scopeKey} client={client} locale={locale} />;
  }
  if (view === "mine") {
    return <MyEquipment key={scopeKey} client={client} locale={locale} />;
  }
  return view === "create" ? (
    <EquipmentCreate key={scopeKey} client={client} locale={locale} />
  ) : (
    <EquipmentList key={scopeKey} client={client} locale={locale} />
  );
}
