import React from "react";
import { Route } from "react-router-dom";
import { RequireSurface } from "@corely/web-shared/shared/permissions";
import { TrainingPathsPage, TrainingRecordsPage } from "@corely/web-features/modules/learning";

/** Learning screens. Backend permissions and app enablement are enforced by the API. */
export const learningRoutes = (
  <>
    {(
      [
        ["/learning/paths", "list"],
        ["/learning/paths/new", "create"],
        ["/learning/paths/:pathId", "detail"],
        ["/learning/paths/:pathId/edit", "edit"],
      ] as const
    ).map(([path, view]) => (
      <Route
        key={path}
        path={path}
        element={
          <RequireSurface surfaces={["platform"]}>
            <TrainingPathsPage view={view} />
          </RequireSurface>
        }
      />
    ))}
    {(
      [
        ["/learning/my", "mine"],
        ["/learning/records", "records"],
        ["/learning/records/assign", "assign"],
        ["/learning/assignments/:assignmentId", "assignment"],
        ["/learning/overview", "overview"],
        ["/learning/overview/:pathId", "pathOverview"],
      ] as const
    ).map(([path, view]) => (
      <Route
        key={path}
        path={path}
        element={
          <RequireSurface surfaces={["platform"]}>
            <TrainingRecordsPage view={view} />
          </RequireSurface>
        }
      />
    ))}
  </>
);
