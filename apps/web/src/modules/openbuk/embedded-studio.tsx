import { resolveCorelyLocale } from "@corely/contracts";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useQueryClient } from "@tanstack/react-query";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { getActiveWorkspaceId } from "@corely/web-shared/shared/workspaces/workspace-store";
import { useLayoutEffect, useMemo, useRef } from "react";
import { useMatch, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import messages from "./shared/locales/i18n.json";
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
  const { user } = useAuth();
  const queryClient = useQueryClient();
  // Workspace switches retain this query. An auth change clears the old session's queries.
  const workspaceList = { queryKey: ["workspaces", user?.activeTenantId], exact: true } as const;
  const sessionWorkspaceList = queryClient.getQueryCache().find(workspaceList);
  const isMounted = useRef(false);
  useLayoutEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);
  const { i18n } = useTranslation();
  const locale = resolveCorelyLocale(i18n.resolvedLanguage ?? i18n.language);
  const copy = messages[locale];
  const review = useMatch("/openbuk/app/reviews/:id");
  const reviewId = review?.params.id;
  return (
    <div className="openbuk-staff space-y-6 p-4 sm:p-6 lg:p-8">
      <LanguageProvider interfaceLocale={locale}>
        {reviewId ? (
          <AppointmentReviewScreen id={reviewId} />
        ) : (
          <StudioPage
            embedded
            backofficeWorkspace={activeWorkspace}
            onWorkspaceSaved={(workspace, action) => {
              if (
                !sessionWorkspaceList ||
                queryClient.getQueryCache().find(workspaceList) !== sessionWorkspaceList
              ) {
                return false;
              }
              const selectedId = getActiveWorkspaceId();
              const keepSelection =
                isMounted.current &&
                (selectedId === workspace.id || (selectedId === null && activeWorkspace === null));
              if (keepSelection) {
                setWorkspace(workspace.id, workspace);
              } else {
                toast.success(action === "publish" ? copy.live : copy.draftSaved, {
                  description: workspace.name,
                });
                void queryClient.invalidateQueries(workspaceList);
              }
              void queryClient.invalidateQueries({ queryKey: bookingWorkspaceQueryKey });
              return keepSelection;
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
