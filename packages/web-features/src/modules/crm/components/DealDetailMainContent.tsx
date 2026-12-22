import { CrmCustomFields } from "./crm-custom-fields";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import React from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@corely/ui";
import { Card, CardContent, CardHeader, CardTitle } from "@corely/ui";
import { Skeleton } from "@corely/web-shared/shared/components/Skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@corely/ui";
import { Switch } from "@corely/ui";
import type {
  ChannelDefinition,
  CommunicationAiSummarizeOutput,
  CreateActivityToolCard,
  DealAiHealth,
  DealAiInsights,
  DealAiRecommendation,
  DealDto,
  TimelineItem,
} from "@corely/contracts";
import { DealAiHealthBadge } from "./DealAiHealthBadge";
import { DealAiInsightsCard } from "./DealAiInsightsCard";
import { DealAiRecommendationsCard } from "./DealAiRecommendationsCard";
import { DealDetailsCard } from "./DealDetailsCard";
import { DealHeader } from "./DealHeader";
import { DealMetaSidebar } from "./DealMetaSidebar";
import { DealQuickActions } from "./DealQuickActions";
import { ActivityComposer } from "./ActivityComposer";
import { TimelineView } from "./TimelineView";
import { CrmPinnedNotes } from "./crm-pinned-notes";
import { SequenceEnrollmentCard } from "./SequenceEnrollmentCard";

interface DealDetailMainContentProps {
  deal: DealDto;
  customerLink?: { label: string; href: string };
  canReadCustomers: boolean;
  canManageDeal: boolean;
  canReadActivities: boolean;
  canManageActivities: boolean;
  stages: { id: string; name: string; isClosed?: boolean }[];
  isOpen: boolean;
  detailsEditing: boolean;
  onDetailsEditingChange: (open: boolean) => void;
  onUpdateDetails: (patch: {
    notes?: string;
    probability?: number;
    expectedCloseDate?: string;
  }) => void;
  updateDealPending: boolean;
  health: DealAiHealth | null;
  onEditHeader: () => void;
  onChangeStage: (stageId: string) => void;
  onMarkWon: () => void;
  onMarkLost: () => void;
  onDelete: () => void;
  timelineFilter: string;
  onTimelineFilterChange: (value: string) => void;
  channels: ChannelDefinition[];
  channelsLoading: boolean;
  timelineChannels: string[];
  onToggleTimelineChannel: (channelKey: string) => void;
  timelineLoading: boolean;
  timelineError: boolean;
  onRetryTimeline: () => void;
  timelineHasMore: boolean;
  timelineMorePending: boolean;
  onLoadMoreTimeline: () => void;
  timelineItems: TimelineItem[];
  aiEnabled: boolean;
  offline: boolean;
  insightsLoading: boolean;
  insightsError: string | null;
  insights: DealAiInsights | null;
  onGenerateInsights: () => void;
  recommendationsLoading: boolean;
  recommendationsError: string | null;
  recommendations: DealAiRecommendation[];
  onRefreshRecommendations: () => void;
  onApplyRecommendation: (recommendation: DealAiRecommendation) => void;
  intentSentimentEnabled: boolean;
  onToggleIntentSentiment: (enabled: boolean) => void;
  updateAiSettingsPending: boolean;
  summarizePending: boolean;
  summaryError: string | null;
  summaryResult: CommunicationAiSummarizeOutput | null;
  onSelectFollowUpToolCard: (toolCard: CreateActivityToolCard) => void;
  onQuickNote: (subject: string, body?: string) => void;
  quickActionsDisabled: boolean;
  onSelectChannel: (channel: ChannelDefinition) => void;
  contactContext: Record<string, string | undefined>;
}

export const DealDetailMainContent: React.FC<DealDetailMainContentProps> = ({
  deal,
  customerLink,
  canReadCustomers,
  canManageDeal,
  canReadActivities,
  canManageActivities,
  stages,
  isOpen,
  detailsEditing,
  onDetailsEditingChange,
  onUpdateDetails,
  updateDealPending,
  health,
  onEditHeader,
  onChangeStage,
  onMarkWon,
  onMarkLost,
  onDelete,
  timelineFilter,
  onTimelineFilterChange,
  channels,
  channelsLoading,
  timelineChannels,
  onToggleTimelineChannel,
  timelineLoading,
  timelineError,
  onRetryTimeline,
  timelineHasMore,
  timelineMorePending,
  onLoadMoreTimeline,
  timelineItems,
  aiEnabled,
  offline,
  insightsLoading,
  insightsError,
  insights,
  onGenerateInsights,
  recommendationsLoading,
  recommendationsError,
  recommendations,
  onRefreshRecommendations,
  onApplyRecommendation,
  intentSentimentEnabled,
  onToggleIntentSentiment,
  updateAiSettingsPending,
  summarizePending,
  summaryError,
  summaryResult,
  onSelectFollowUpToolCard,
  onQuickNote,
  quickActionsDisabled,
  onSelectChannel,
  contactContext,
}) => {
  const uiCopy = useUiCopy("ui.crm-dealdetailmaincontent");
  const { t } = useTranslation();

  return (
    <>
      <DealHeader
        deal={deal}
        stages={stages}
        healthBadge={<DealAiHealthBadge visible={aiEnabled} health={health} />}
        onEdit={canManageDeal ? onEditHeader : undefined}
        onChangeStage={canManageDeal ? onChangeStage : undefined}
        onMarkWon={canManageDeal ? onMarkWon : undefined}
        onMarkLost={canManageDeal ? onMarkLost : undefined}
        onDelete={canManageDeal ? onDelete : undefined}
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <DealDetailsCard
            deal={deal}
            onSave={onUpdateDetails}
            isSaving={updateDealPending}
            editing={canManageDeal && detailsEditing}
            readOnly={!canManageDeal}
            onEditingChange={onDetailsEditingChange}
          />

          {canReadActivities && <CrmPinnedNotes entityType="deal" entityId={deal.id} />}
          {canReadActivities && (
            <Card>
              <CardContent className="p-0">
                <Tabs value={timelineFilter} onValueChange={onTimelineFilterChange}>
                  <div className="flex flex-col gap-3 px-6 pt-6">
                    <div>
                      <p className="text-lg font-semibold">{t("crm.timeline.title")}</p>
                      <p className="text-sm text-muted-foreground">{t("crm.timeline.subtitle")}</p>
                    </div>
                    <TabsList
                      className="max-w-full justify-start overflow-x-auto"
                      aria-label={t("crm.timeline.title")}
                    >
                      <TabsTrigger value="ALL">{t("crm.timeline.filters.all")}</TabsTrigger>
                      <TabsTrigger value="NOTE">{t("crm.timeline.filters.notes")}</TabsTrigger>
                      <TabsTrigger value="CALL">{t("crm.timeline.filters.calls")}</TabsTrigger>
                      <TabsTrigger value="MEETING">
                        {t("crm.timeline.filters.meetings")}
                      </TabsTrigger>
                      <TabsTrigger value="TASK">{t("crm.timeline.filters.tasks")}</TabsTrigger>
                      <TabsTrigger value="COMMUNICATION">
                        {t("crm.timeline.filters.communications")}
                      </TabsTrigger>
                      <TabsTrigger value="STAGE">{t("crm.timeline.filters.stage")}</TabsTrigger>
                    </TabsList>
                  </div>
                  {channels.length ? (
                    <div className="px-6 pt-3 flex flex-wrap items-center gap-2">
                      {channels.map((channel) => {
                        const active = timelineChannels.includes(channel.key);
                        return (
                          <Button
                            key={channel.key}
                            type="button"
                            variant={active ? "secondary" : "outline"}
                            size="sm"
                            className="h-7 px-2 text-xs"
                            onClick={() => onToggleTimelineChannel(channel.key)}
                          >
                            {channel.label}
                          </Button>
                        );
                      })}
                    </div>
                  ) : null}
                  <TabsContent value={timelineFilter}>
                    <div className="p-6">
                      {timelineLoading ? (
                        <Skeleton className="h-24" />
                      ) : (
                        <div className="space-y-3">
                          {timelineError && (
                            <Button variant="outline" onClick={onRetryTimeline}>
                              {t("common.retry")}
                            </Button>
                          )}
                          <TimelineView
                            target={{ type: "deal", id: deal.id }}
                            items={timelineItems}
                          />
                          {timelineHasMore && (
                            <Button
                              variant="outline"
                              disabled={timelineMorePending}
                              onClick={onLoadMoreTimeline}
                            >
                              {t("crm.notes.loadMore")}
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  </TabsContent>
                </Tabs>
              </CardContent>
            </Card>
          )}

          {canManageActivities && (
            <ActivityComposer
              dealId={deal.id}
              partyId={canReadCustomers ? deal.partyId : undefined}
            />
          )}
        </div>

        <div className="space-y-6">
          {canManageDeal && canManageActivities && (
            <DealQuickActions
              deal={deal}
              stages={stages}
              onChangeStage={onChangeStage}
              onMarkWon={onMarkWon}
              onMarkLost={onMarkLost}
              onQuickNote={onQuickNote}
              onDelete={onDelete}
              disabled={quickActionsDisabled || !isOpen}
              channels={channels}
              channelsLoading={channelsLoading}
              onSelectChannel={onSelectChannel}
              contactContext={contactContext}
            />
          )}

          <CrmCustomFields target={{ type: "DEALS", id: deal.id }} />
          <DealAiInsightsCard
            enabled={aiEnabled}
            offline={offline}
            loading={insightsLoading}
            error={insightsError}
            insights={insights}
            onGenerate={onGenerateInsights}
          />

          <DealAiRecommendationsCard
            enabled={aiEnabled}
            offline={offline}
            loading={recommendationsLoading}
            error={recommendationsError}
            recommendations={recommendations}
            onRefresh={onRefreshRecommendations}
            onApply={onApplyRecommendation}
          />

          {aiEnabled ? (
            <Card data-testid="crm-deal-ai-summary-card">
              <CardHeader className="pb-3">
                <CardTitle>{uiCopy("communication-ai")}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <div className="flex items-center justify-between rounded-md border px-3 py-2">
                  <div>
                    <p className="font-medium">{uiCopy("inbound-intent-sentiment")}</p>
                    <p className="text-xs text-muted-foreground">
                      {uiCopy("classify-inbound-communication-intent")}
                    </p>
                  </div>
                  <Switch
                    checked={intentSentimentEnabled}
                    onCheckedChange={onToggleIntentSentiment}
                    disabled={updateAiSettingsPending}
                  />
                </div>

                {offline ? (
                  <p className="text-xs text-muted-foreground">
                    {uiCopy("ai-requires-connection")}
                  </p>
                ) : null}

                {summarizePending ? (
                  <div className="space-y-2">
                    <Skeleton className="h-4 w-5/6" />
                    <Skeleton className="h-4 w-4/6" />
                  </div>
                ) : null}

                {!summarizePending && summaryError ? (
                  <p className="text-xs text-destructive">{summaryError}</p>
                ) : null}

                {!summarizePending && !summaryError && summaryResult ? (
                  <div className="space-y-3">
                    <p>{summaryResult.result.summary}</p>
                    {summaryResult.intentSentiment ? (
                      <p className="text-xs text-muted-foreground">
                        {uiCopy("intent") + " "}
                        {summaryResult.intentSentiment.intentLabels.join(", ")}
                        {" " + uiCopy("sentiment")} {summaryResult.intentSentiment.sentiment}
                        {" " + uiCopy("confidence")}{" "}
                        {Math.round(summaryResult.intentSentiment.confidence * 100)}%
                      </p>
                    ) : null}
                    {summaryResult.followUpToolCards.length ? (
                      <div className="space-y-2">
                        {summaryResult.followUpToolCards.map((toolCard) => (
                          <div
                            key={toolCard.idempotencyKey ?? toolCard.title}
                            className="border rounded-md p-2 flex items-center justify-between gap-2"
                          >
                            <div>
                              <p className="font-medium text-xs">{toolCard.payload.subject}</p>
                              <p className="text-[11px] text-muted-foreground">{toolCard.title}</p>
                            </div>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => onSelectFollowUpToolCard(toolCard)}
                            >
                              {uiCopy("create-follow-up")}
                            </Button>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {!summarizePending && !summaryError && !summaryResult ? (
                  <p className="text-xs text-muted-foreground">{uiCopy("add-a-note-or")}</p>
                ) : null}
              </CardContent>
            </Card>
          ) : null}

          <SequenceEnrollmentCard entityType="deal" entityId={deal.id} />
          <DealMetaSidebar deal={deal} customerLink={customerLink} />
        </div>
      </div>
    </>
  );
};
