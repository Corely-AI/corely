import { Button } from "@corely/ui";
import { PageLoadingSkeleton } from "@corely/web-shared/shared/components/page-loading-skeleton";
import { Link, Navigate, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { resolveCorelyLocale } from "@corely/contracts";
import { useBookingWorkspace } from "./use-booking-workspace";
import messages from "./shared/locales/i18n.json";

export function BookingEntry() {
  const location = useLocation();
  const { i18n, t } = useTranslation();
  const state = useBookingWorkspace();
  const copy = messages[resolveCorelyLocale(i18n.resolvedLanguage ?? i18n.language)];
  if (state.isLoading) {
    return <PageLoadingSkeleton variant="list" />;
  }
  if (state.isError) {
    return (
      <div className="space-y-4 p-6">
        <p role="alert">{copy.requestFailed}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => void state.refetch()}>
            {copy.retry}
          </Button>
          <Button asChild variant="outline">
            <Link to={{ pathname: "/booking/bookings", search: location.search }}>
              {t("nav.booking.appointments")}
            </Link>
          </Button>
        </div>
      </div>
    );
  }
  return (
    <Navigate
      to={{
        pathname: state.data?.hasPublishedStudio ? "/openbuk/app" : "/booking/bookings",
        search: location.search,
        hash: location.hash,
      }}
      replace
    />
  );
}
