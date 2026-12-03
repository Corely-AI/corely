import { PageLoadingSkeleton } from "@corely/web-shared/shared/components/page-loading-skeleton";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { Navigate, useLocation } from "react-router-dom";
import { hasPublicBooking, useBookingWorkspace } from "./use-booking-workspace";

export function BookingEntry() {
  const { activeWorkspace, activeWorkspaceId } = useWorkspace();
  const location = useLocation();
  const checkStudio = hasPublicBooking(activeWorkspace);
  const state = useBookingWorkspace(checkStudio);
  if ((activeWorkspaceId && !activeWorkspace) || (checkStudio && state.isLoading)) {
    return <PageLoadingSkeleton variant="list" />;
  }
  return (
    <Navigate
      to={{
        pathname:
          checkStudio && state.isSuccess && state.data.hasPublishedStudio
            ? "/openbuk/app"
            : "/booking/bookings",
        search: location.search,
        hash: location.hash,
      }}
      replace
    />
  );
}
