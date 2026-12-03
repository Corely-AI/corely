import React from "react";
import { Navigate, Route } from "react-router-dom";
import { RequirePermission, RequireSurface } from "@corely/web-shared/shared/permissions";
import { useSurfaceId } from "@corely/web-shared/shared/surface";
import { RequireCapability } from "@corely/web-shared/shared/workspaces/RequireCapability";
import { AssistantPage } from "../../modules/assistant";

const SurfaceAssistantPage = () => {
  const surfaceId = useSurfaceId();

  if (surfaceId === "pos") {
    return <Navigate to="/restaurant/copilot" replace />;
  }

  return <AssistantPage activeModule={surfaceId === "crm" ? "crm" : "freelancer"} />;
};

export const assistantRoutes = (
  <>
    <Route path="/assistant" element={<SurfaceAssistantPage />} />
    <Route path="/assistant/t/:threadId" element={<SurfaceAssistantPage />} />
    {["/crm/assistant", "/crm/assistant/t/:threadId"].map((path) => (
      <Route
        key={path}
        path={path}
        element={
          <RequireSurface surfaces={["platform", "crm"]}>
            <RequireCapability capability="crm.advanced">
              <RequirePermission permission="crm.deals.read">
                <AssistantPage basePath="/crm/assistant" activeModule="crm" />
              </RequirePermission>
            </RequireCapability>
          </RequireSurface>
        }
      />
    ))}
  </>
);
