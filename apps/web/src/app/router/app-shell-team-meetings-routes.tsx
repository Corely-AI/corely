import React from "react";
import { Route } from "react-router-dom";
import { RequireSurface } from "@corely/web-shared/shared/permissions";
import { TeamMeetingsPage } from "@corely/web-features/modules/team-meetings";

/**
 * Internal meeting records with participants and an agenda. Served under `/team-meetings`;
 * Booking's appointment meeting links are a different concept. Backend permissions, app
 * enablement and participation are enforced by the API.
 */
export const teamMeetingsRoutes = (
  <>
    {(
      [
        ["/team-meetings", "list"],
        ["/team-meetings/new", "create"],
        // A literal path: it stays above `:meetingId` so it is never read as an id.
        ["/team-meetings/decisions", "decisions"],
        ["/team-meetings/:meetingId", "detail"],
      ] as const
    ).map(([path, view]) => (
      <Route
        key={path}
        path={path}
        element={
          <RequireSurface surfaces={["platform"]}>
            <TeamMeetingsPage view={view} />
          </RequireSurface>
        }
      />
    ))}
  </>
);
