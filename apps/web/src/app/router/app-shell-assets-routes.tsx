import React from "react";
import { Route } from "react-router-dom";
import { RequireSurface } from "@corely/web-shared/shared/permissions";
import { EquipmentPage } from "@corely/web-features/modules/assets";

/**
 * Equipment register. Served under `/equipment` because `/assets/*` holds the static build
 * output. Backend permissions and app enablement are enforced by the API.
 */
export const assetsRoutes = (
  <>
    {(
      [
        ["/equipment", "list"],
        ["/equipment/new", "create"],
        ["/equipment/custody", "custody"],
        ["/equipment/follow-ups", "followUps"],
        ["/equipment/mine", "mine"],
        ["/equipment/:equipmentId", "detail"],
      ] as const
    ).map(([path, view]) => (
      <Route
        key={path}
        path={path}
        element={
          <RequireSurface surfaces={["platform"]}>
            <EquipmentPage view={view} />
          </RequireSurface>
        }
      />
    ))}
  </>
);
