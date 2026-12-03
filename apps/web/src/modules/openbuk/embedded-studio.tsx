import { useQueryClient } from "@tanstack/react-query";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { useMemo } from "react";
import { useMatch, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { LanguageProvider } from "./shared/i18n";
import { Loading } from "./shared/ui";
import { OperationsPlanForm } from "./modules/studio/operations-plan-form";
import StudioPage from "./modules/studio/studio-page";
import {
  AppointmentReviewPanel,
  appointmentReviewClient,
  ReviewUnavailable,
} from "./modules/studio/appointment-review";
import { bookingWorkspaceQueryKey } from "./use-booking-workspace";
import "./styles/staff.css";

export default function EmbeddedStudio() {
  const { activeWorkspace, setWorkspace } = useWorkspace();
  const queryClient = useQueryClient();
  const { i18n } = useTranslation();
  const review = useMatch("/openbuk/app/reviews/:id");
  const reviewId = review?.params.id;
  return (
    <div className="openbuk-staff space-y-6 p-4 sm:p-6 lg:p-8">
      <LanguageProvider interfaceLocale={i18n.resolvedLanguage ?? i18n.language}>
        {reviewId ? (
          <AppointmentReviewScreen id={reviewId} />
        ) : (
          <StudioPage
            embedded
            backofficeWorkspace={activeWorkspace}
            onWorkspaceSaved={(workspace) => {
              setWorkspace(workspace.id, workspace);
              void queryClient.invalidateQueries({ queryKey: bookingWorkspaceQueryKey });
            }}
          />
        )}
      </LanguageProvider>
    </div>
  );
}

function AppointmentReviewScreen({ id }: { id: string }) {
  const [params] = useSearchParams();
  const { activeWorkspaceId, workspaces, isLoading } = useWorkspace();
  const workspace = workspaces.find(
    (entry) => entry.id === (params.get("workspaceId") ?? activeWorkspaceId)
  );
  const client = useMemo(
    () => (workspace ? appointmentReviewClient(id, workspace.id) : null),
    [id, workspace]
  );
  if (isLoading) {
    return <Loading />;
  }
  if (id === "new" && workspace) {
    return <OperationsPlanForm key={workspace.id} workspaceId={workspace.id} />;
  }
  return workspace && client ? (
    <AppointmentReviewPanel
      key={`${workspace.id}/${id}`}
      client={client}
      workspaceName={workspace.name}
    />
  ) : (
    <ReviewUnavailable />
  );
}
