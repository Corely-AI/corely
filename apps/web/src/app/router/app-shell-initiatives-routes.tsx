import React from "react";
import { Route } from "react-router-dom";
import { RequireSurface } from "@corely/web-shared/shared/permissions";
import { InitiativesPage } from "@corely/web-features/modules/initiatives";

/** Initiative register. Backend permissions, membership and app enablement are enforced by the API. */
export const initiativesRoutes = (
  <>
    {(
      [
        ["/initiatives", "list"],
        ["/initiatives/new", "create"],
        ["/initiatives/:initiativeId", "detail"],
      ] as const
    ).map(([path, view]) => (
      <Route
        key={path}
        path={path}
        element={
          <RequireSurface surfaces={["platform"]}>
            <InitiativesPage view={view} />
          </RequireSurface>
        }
      />
    ))}
  </>
);
