import React from "react";
import { Route } from "react-router-dom";
import { RequireSurface } from "@corely/web-shared/shared/permissions";
import {
  MyTimePage,
  TimeReviewPage,
  TimeSourcesPage,
  TimeStaffPage,
} from "../../modules/working-time";

const timePages: Array<[path: string, page: React.ReactNode]> = [
  ["/time/me", <MyTimePage key="me" />],
  ["/time/review", <TimeReviewPage key="review" />],
  ["/time/review/:staffId", <TimeStaffPage key="staff" />],
  ["/time/sources", <TimeSourcesPage key="sources" />],
];

/** Corely Time routes. Backend permissions and the `time` entitlement remain authoritative. */
export const timeRoutes = (
  <>
    {timePages.map(([path, page]) => (
      <Route
        key={path}
        path={path}
        element={<RequireSurface surfaces={["platform"]}>{page}</RequireSurface>}
      />
    ))}
  </>
);
