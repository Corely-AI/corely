import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import {
  LoadingSkeleton,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@corely/ui";
import { useWorkspaceConfig } from "@/shared/workspaces/workspace-config-provider";
import { coachingApi } from "@/lib/coaching-api";
import { PageLayout } from "@/shared/crud";
import { ProgrammeCard } from "../components/programme-card";
import { coachingKeys } from "../queries";

export const CoachingEngagementDetailPage = () => {
  const uiCopy = useUiCopy("ui.coaching-engagements-coachingengagementdetailpage");
  const bookingCopy = useUiCopy("ui.booking-bookingdetailpage");
  const { t } = useTranslation();
  const { navigationGroups } = useWorkspaceConfig();
  const canPrepareAgreement = navigationGroups.some((group) =>
    group.items.some((item) => item.route === "/sign/templates")
  );
  const { engagementId = "" } = useParams();
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: coachingKeys.detail(engagementId),
    queryFn: () => coachingApi.getEngagement(engagementId),
    enabled: Boolean(engagementId),
  });

  const checkoutMutation = useMutation({
    mutationFn: () => coachingApi.createCheckoutSession(engagementId),
    onSuccess: (result) => {
      window.open(result.checkoutUrl, "_blank", "noopener,noreferrer");
    },
    onError: () => toast.error(t("coaching.detail.checkoutError")),
  });

  const exportMutation = useMutation({
    mutationFn: () => coachingApi.requestExportBundle(engagementId),
    onSuccess: async () => {
      toast.success(t("coaching.detail.exportQueued"));
      await queryClient.invalidateQueries({ queryKey: coachingKeys.detail(engagementId) });
    },
    onError: () => toast.error(t("coaching.detail.exportError")),
  });

  if (isLoading) {
    return (
      <LoadingSkeleton
        variant="detail"
        label={t("common.loading")}
        className="p-6 lg:p-8"
        withHeading
      />
    );
  }

  if (!data) {
    return (
      <p role="alert" className="p-6 text-destructive">
        {t("common.error")}
      </p>
    );
  }

  const { engagement, artifacts, timeline, aiSummary, programme } = data;
  const sessions = programme
    ? [...data.sessions].sort((left, right) => (left.sequenceNo ?? 0) - (right.sequenceNo ?? 0))
    : data.sessions;

  return (
    <PageLayout>
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-sm text-muted-foreground">
            <Link to="/coaching/engagements">{t("coaching.engagements.title")}</Link>
          </div>
          <h1 className="text-2xl font-semibold">
            {engagement.offer.title[engagement.locale] ??
              engagement.offer.title.en ??
              engagement.id}
          </h1>
          <div className="mt-2 flex flex-wrap gap-2">
            <Badge>{engagement.status}</Badge>
            <Badge variant="secondary">{engagement.paymentStatus}</Badge>
            <Badge variant="outline">{engagement.contractStatus}</Badge>
          </div>
        </div>
        <div className="flex gap-2">
          {engagement.paymentStatus !== "captured" ? (
            <Button onClick={() => checkoutMutation.mutate()} disabled={checkoutMutation.isPending}>
              {t("coaching.detail.openCheckout")}
            </Button>
          ) : null}
          <Button
            variant="outline"
            onClick={() => exportMutation.mutate()}
            disabled={exportMutation.isPending}
          >
            {t("coaching.detail.exportBundle")}
          </Button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {programme && <ProgrammeCard engagementId={engagementId} programme={programme} />}
        <Card>
          <CardHeader>
            <CardTitle>{t("coaching.detail.sections.overview")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div>
              {uiCopy("client") + " "}
              {engagement.clientPartyId}
            </div>
            <div>
              {uiCopy("coach-user") + " "}
              {engagement.coachUserId}
            </div>
            <div>
              {uiCopy("offer-price") + " "}
              {engagement.offer.priceCents / 100} {engagement.offer.currency}
            </div>
            <div>
              {uiCopy("invoice") + " "}
              {engagement.invoiceId ?? t("common.notSet")}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("coaching.detail.sections.workflow")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {canPrepareAgreement && (
              <Link
                className="underline"
                to={"/sign/templates?coaching=" + encodeURIComponent(engagementId)}
              >
                {t("sign.coachingAgreement")}
              </Link>
            )}
            <div>
              {uiCopy("status") + " "}
              {engagement.status}
            </div>
            <div>
              {uiCopy("payment") + " "}
              {engagement.paymentStatus}
            </div>
            <div>
              {uiCopy("contract") + " "}
              {engagement.contractStatus}
            </div>
            <div>
              {uiCopy("signed-contract-doc") + " "}
              {engagement.signedContractDocumentId ?? t("common.notSet")}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("coaching.detail.sections.sessions")}</CardTitle>
          </CardHeader>
          <CardContent className="max-h-[32rem] space-y-3 overflow-y-auto text-sm">
            {sessions.map((session) => (
              <div key={session.id} className="rounded border p-3">
                {programme && session.sequenceNo && (
                  <div className="font-medium">
                    {t("coaching.programme.session", { number: session.sequenceNo })}
                  </div>
                )}
                <div>{new Date(session.startAt).toLocaleString()}</div>
                <div>{session.status}</div>
                <div className="space-y-1">
                  {session.bookingId && (
                    <Link
                      className="block underline"
                      to={`/booking/bookings/${encodeURIComponent(session.bookingId)}`}
                    >
                      {bookingCopy("booking-details")}
                    </Link>
                  )}
                  {session.meetingLink ??
                    (!session.bookingId && t("coaching.sessions.pendingMeeting"))}
                </div>
                <div>
                  {uiCopy("prep") + " "}
                  {session.prepSubmittedAt ?? t("common.notSet")}
                </div>
                <div>
                  {uiCopy("debrief") + " "}
                  {session.debriefSubmittedAt ?? t("common.notSet")}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("coaching.detail.sections.documents")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {artifacts.map((artifact) => (
              <div key={artifact.document.id} className="rounded border p-3">
                <div className="font-medium">{artifact.title}</div>
                <div>{artifact.kind}</div>
                <div>{artifact.document.status}</div>
              </div>
            ))}
            {artifacts.length === 0 ? <div>{t("coaching.detail.noArtifacts")}</div> : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("coaching.detail.sections.activity")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {timeline.map((entry) => (
              <div key={entry.id} className="rounded border p-3">
                <div className="font-medium">{entry.eventType}</div>
                <div>{new Date(entry.occurredAt).toLocaleString()}</div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t("coaching.detail.sections.aiSummary")}</CardTitle>
          </CardHeader>
          <CardContent className="text-sm">
            {aiSummary ?? t("coaching.detail.noAiSummary")}
          </CardContent>
        </Card>
      </div>
    </PageLayout>
  );
};
