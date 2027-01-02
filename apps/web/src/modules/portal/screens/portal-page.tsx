import { useEffect, useState } from "react";
import { Navigate, Route, Routes, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { usePortalSession } from "../portal-session";
import { PortalDashboardPage } from "./portal-dashboard-page";
import { PortalLoginPage } from "./portal-login-page";

/** Student and guardian portal. It has its own sign-in and does not use the Backoffice shell. */
export default function PortalPage() {
  const workspaceSlug = (useParams().workspaceSlug ?? "").toLowerCase();
  return <WorkspacePortal key={workspaceSlug} workspaceSlug={workspaceSlug} />;
}

function WorkspacePortal({ workspaceSlug }: { workspaceSlug: string }) {
  const { t } = useTranslation();
  const { workspaceSlug: sessionSlug, accessToken, refreshSession } = usePortalSession();
  const signedIn = sessionSlug === workspaceSlug;
  const [restoring, setRestoring] = useState(signedIn && !accessToken);
  const title = t("portal.login.title");
  const portalPath = `/w/${encodeURIComponent(workspaceSlug)}/portal`;

  useEffect(() => {
    document.title = title;
  }, [title]);

  useEffect(() => {
    if (restoring) {
      void refreshSession().finally(() => setRestoring(false));
    }
  }, [restoring, refreshSession]);

  if (restoring) {
    return (
      <div
        role="status"
        aria-label={t("common.loading")}
        className="min-h-screen flex items-center justify-center bg-slate-950"
      >
        <div className="w-8 h-8 border-2 border-teal-400 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <Routes>
      <Route
        path="login"
        element={
          signedIn ? (
            <Navigate to={portalPath} replace />
          ) : (
            <PortalLoginPage workspaceSlug={workspaceSlug} />
          )
        }
      />
      <Route
        path="*"
        element={
          signedIn ? (
            <PortalDashboardPage workspaceSlug={workspaceSlug} />
          ) : (
            <Navigate to={`${portalPath}/login`} replace />
          )
        }
      />
    </Routes>
  );
}
