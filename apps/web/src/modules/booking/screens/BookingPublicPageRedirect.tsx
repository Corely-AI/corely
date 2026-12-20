import { useEffect } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import type { OpenBukStudioResponse } from "@corely/contracts";
import { Button, Card, CardContent } from "@corely/ui";
import { defaultApiBaseUrl } from "@corely/web-shared/lib/api-base-url";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { getPublicBookingUrl } from "@corely/web-shared/shared/lib/public-urls";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { publicApi, PublicStudioUnavailableError } from "../../openbuk/shared/api";
import { backofficeBookingLink } from "../../openbuk/shared/brand";
import { hasPublicBooking } from "../../openbuk/use-booking-workspace";

export default function BookingPublicPageRedirect() {
  const uiCopy = useUiCopy("ui.booking-bookingpublicpageredirect");
  const { activeWorkspace, isLoading } = useWorkspace();
  const { user } = useAuth();
  const workspaceId = activeWorkspace?.id;
  const workspaceSlug = activeWorkspace?.slug?.trim();
  const published = !isLoading && hasPublicBooking(activeWorkspace);
  const studio = useQuery({
    queryKey: ["booking-public-page", user?.userId, user?.activeTenantId, workspaceId],
    networkMode: "always",
    retry: false,
    queryFn:
      workspaceId && published
        ? async ({ signal }) => {
            const { studio } = await apiClient.request<OpenBukStudioResponse>(
              "/openbuk/studio",
              { headers: { "X-Workspace-Id": workspaceId } },
              { workspaceScope: "none", signal }
            );
            if (!studio) {
              return getPublicBookingUrl(workspaceSlug || "booking", workspaceSlug);
            }
            try {
              await publicApi(studio.slug, "studio", { signal }, defaultApiBaseUrl);
              return backofficeBookingLink(studio.slug);
            } catch (error) {
              if (error instanceof PublicStudioUnavailableError) {
                return null;
              }
              throw error;
            }
          }
        : skipToken,
  });
  const loading = isLoading || (published && studio.isFetching);
  const failed = published && studio.isError;
  const publicBookingUrl = published && !loading && !failed ? studio.data : null;

  useEffect(() => {
    if (publicBookingUrl) {
      window.location.replace(publicBookingUrl);
    }
  }, [publicBookingUrl]);

  return (
    <div className="p-6 lg:p-8">
      <Card>
        <CardContent className="space-y-4 p-6">
          <h1 className="text-xl font-semibold">
            {uiCopy(
              loading || publicBookingUrl ? "opening-booking-page" : "booking-page-unavailable"
            )}
          </h1>
          <p className="text-sm text-muted-foreground" role={failed ? "alert" : "status"}>
            {uiCopy(
              loading || publicBookingUrl
                ? "redirecting-you-to-the"
                : failed
                  ? "booking-page-load-failed"
                  : "booking-page-unpublished"
            )}
          </p>
          {publicBookingUrl && (
            <Button asChild variant="outline">
              <a href={publicBookingUrl}>
                <ExternalLink className="mr-2 h-4 w-4" />
                {uiCopy("open-booking-page")}
              </a>
            </Button>
          )}
          {failed && (
            <Button variant="outline" onClick={() => void studio.refetch()}>
              {uiCopy("retry")}
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
