import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { AssignTraining } from "./assign-training";
import { AssignmentDetail } from "./assignment-detail";
import { createLearningClient } from "./learning-client";
import { MyTraining } from "./my-training";
import { PathOverview } from "./path-overview";
import { TrainingOverview } from "./training-overview";
import { TrainingRecords } from "./training-records";

/** Routed entry for assigned training, completion records and the overview. */
export function TrainingRecordsPage({
  view,
}: {
  view: "mine" | "records" | "assign" | "assignment" | "overview" | "pathOverview";
}) {
  const { activeWorkspaceId } = useWorkspace();
  const { user } = useAuth();
  const { i18n } = useTranslation();
  const { assignmentId = "", pathId = "" } = useParams();
  const locale = i18n.language.split("-")[0];
  const client = useMemo(
    () => createLearningClient(apiClient, activeWorkspaceId ?? ""),
    [activeWorkspaceId]
  );
  // Re-mount on identity/workspace change so no previous workspace's records stay visible.
  const scopeKey = JSON.stringify([user?.userId, user?.activeTenantId, activeWorkspaceId]);
  switch (view) {
    case "assignment":
      return (
        <AssignmentDetail
          key={`${scopeKey}:${assignmentId}`}
          client={client}
          assignmentId={assignmentId}
          locale={locale}
        />
      );
    case "overview":
      return <TrainingOverview key={scopeKey} client={client} locale={locale} />;
    case "pathOverview":
      return (
        <PathOverview
          key={`${scopeKey}:${pathId}`}
          client={client}
          pathId={pathId}
          locale={locale}
        />
      );
    case "assign":
      return <AssignTraining key={scopeKey} client={client} locale={locale} />;
    case "records":
      return <TrainingRecords key={scopeKey} client={client} locale={locale} />;
    default:
      return <MyTraining key={scopeKey} client={client} locale={locale} />;
  }
}
