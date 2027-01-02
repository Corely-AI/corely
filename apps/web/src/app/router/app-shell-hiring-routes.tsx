import { Route } from "react-router-dom";
import { RequireSurface } from "@corely/web-shared/shared/permissions";
import { HiringPage } from "@corely/web-features/modules/hiring";

export const hiringRoutes = (
  <>
    {(
      [
        ["/hiring", "list"],
        ["/hiring/new", "create"],
        ["/hiring/:openingId", "detail"],
        ["/hiring/:openingId/edit", "edit"],
      ] as const
    ).map(([path, view]) => (
      <Route
        key={path}
        path={path}
        element={
          <RequireSurface surfaces={["platform"]}>
            <HiringPage view={view} />
          </RequireSurface>
        }
      />
    ))}
  </>
);
