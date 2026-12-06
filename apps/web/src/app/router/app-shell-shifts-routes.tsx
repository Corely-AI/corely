import React from "react";
import { Route } from "react-router-dom";
import { RequireSurface } from "@corely/web-shared/shared/permissions";
import { MyShiftsPage, ShiftRostersPage } from "@corely/web-features/modules/shifts";

/**
 * Manager roster planning and staff self-service. Backend permissions and app enablement are
 * enforced by the API.
 */
export const shiftsRoutes = (
  <>
    <Route
      path="/shifts/rosters"
      element={
        <RequireSurface surfaces={["platform"]}>
          <ShiftRostersPage view="list" />
        </RequireSurface>
      }
    />
    <Route
      path="/shifts/rosters/:periodId"
      element={
        <RequireSurface surfaces={["platform"]}>
          <ShiftRostersPage view="detail" />
        </RequireSurface>
      }
    />
    <Route
      path="/shifts/me"
      element={
        <RequireSurface surfaces={["platform"]}>
          <MyShiftsPage />
        </RequireSurface>
      }
    />
  </>
);
