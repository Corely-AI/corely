import { CrmOutreachMessage } from "./crm-outreach-message";
import { CrmSendDraft } from "./crm-send-draft";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import type { FC } from "react";
import type { ActivityType, CrmMailRecordTarget, TimelineItem } from "@corely/contracts";
import { ActivityTypeIcon } from "./ActivityTypeIcon";
import { CrmNoteControls } from "./crm-note-controls";
import { CrmNoteBody } from "./crm-note-body";
import { ArrowRight } from "lucide-react";
import { MessageCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Markdown } from "@corely/web-shared/shared/components/Markdown";

interface TimelineViewProps {
  items: TimelineItem[];
  target?: CrmMailRecordTarget;
  onDraftSent?: () => void;
}

const looksLikeHtml = (value: string) => /<([a-z][a-z0-9]*)\b[^>]*>[\s\S]*<\/\1>/i.test(value);

export const TimelineView: FC<TimelineViewProps> = ({ items, target, onDraftSent }) => {
  const uiCopy = useUiCopy("ui.crm-timelineview");
  const { t, i18n } = useTranslation();
  if (items.length === 0) {
    return <div className="text-center text-muted-foreground py-8">{t("crm.timeline.empty")}</div>;
  }

  const grouped = items.reduce<Record<string, TimelineItem[]>>((acc, item) => {
    const instant = new Date(item.timestamp);
    const dateKey = [
      instant.getFullYear(),
      String(instant.getMonth() + 1).padStart(2, "0"),
      String(instant.getDate()).padStart(2, "0"),
    ].join("-");
    acc[dateKey] = acc[dateKey] ? [...acc[dateKey], item] : [item];
    return acc;
  }, {});

  const sortedDates = Object.keys(grouped).sort((a, b) => (a < b ? 1 : -1));

  return (
    <div className="space-y-6" data-testid="crm-timeline">
      {sortedDates.map((date) => (
        <div key={date} className="space-y-3">
          <p className="text-xs font-semibold text-muted-foreground">
            {new Date(`${date}T12:00:00`).toLocaleDateString(i18n.language, {
              year: "numeric",
              month: "long",
              day: "numeric",
            })}
          </p>
          <div className="space-y-3">
            {grouped[date].map((item) => {
              const isStageChange = item.type === "STAGE_TRANSITION";
              const isActivity = item.type === "ACTIVITY";
              const communicationStatus =
                item.status ??
                (typeof item.metadata?.communicationStatus === "string"
                  ? item.metadata.communicationStatus
                  : undefined);
              const activityType =
                isActivity && item.metadata && "activityType" in item.metadata
                  ? (item.metadata.activityType as ActivityType | undefined)
                  : undefined;
              const isCommunication =
                item.type === "MESSAGE" || (isActivity && activityType === "COMMUNICATION");
              const direction =
                (typeof item.direction === "string"
                  ? item.direction
                  : typeof item.metadata?.direction === "string"
                    ? item.metadata.direction
                    : undefined
                )?.toUpperCase() ?? "OUTBOUND";
              const isOutbound = direction === "OUTBOUND";
              return (
                <div
                  key={`${item.type}:${item.id}`}
                  className="flex gap-4 pb-3 border-b last:border-0"
                  data-testid={`crm-timeline-item-${item.id}`}
                >
                  <div className="flex-shrink-0 w-8 h-8 rounded-full bg-muted flex items-center justify-center">
                    {isActivity && activityType ? (
                      <ActivityTypeIcon type={activityType} className="w-4 h-4" />
                    ) : isStageChange ? (
                      <ArrowRight className="w-4 h-4" />
                    ) : item.type === "MESSAGE" ? (
                      <MessageCircle className="w-4 h-4" />
                    ) : (
                      <span className="text-xs">•</span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <h4 className="font-medium text-sm">
                          {item.metadata?.mailboxOutreach
                            ? t(isOutbound ? "crm.outreach.email" : "crm.outreach.inbound")
                            : isCommunication && item.channelKey
                              ? t("crm.timeline.channelMessage", { channel: item.channelKey })
                              : item.subject || t("crm.activity.types.communication")}
                        </h4>
                        {communicationStatus ? (
                          <span className="inline-flex mt-1 text-[11px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                            {item.metadata?.sentFromDraft && communicationStatus === "SENT"
                              ? t("crm.mail.draftSent")
                              : item.metadata?.mailboxOutreach
                                ? t(
                                    "crm.outreach." +
                                      (communicationStatus === "SENT"
                                        ? "accepted"
                                        : communicationStatus.toLowerCase())
                                  )
                                : t(
                                    `crm.activity.communication${communicationStatus.charAt(0).toUpperCase() + communicationStatus.slice(1).toLowerCase()}`
                                  )}
                          </span>
                        ) : null}
                        {typeof item.metadata?.mailboxOutreachSender === "string" && (
                          <p className="text-sm break-words text-muted-foreground">
                            {t("crm.outreach.sentBy", {
                              name: item.metadata.mailboxOutreachSender,
                            })}
                          </p>
                        )}
                        {item.metadata?.mailboxOutreach === true && (
                          <CrmOutreachMessage activityId={item.id} target={target} />
                        )}
                        {onDraftSent &&
                          isCommunication &&
                          isOutbound &&
                          item.channelKey === "email" &&
                          communicationStatus === "DRAFT" && (
                            <CrmSendDraft draftId={item.id} onSent={onDraftSent} />
                          )}
                        {item.body &&
                          !item.metadata?.mailboxOutreach &&
                          (isCommunication ? (
                            <div
                              className={`mt-2 flex ${isOutbound ? "justify-end" : "justify-start"}`}
                            >
                              <div
                                className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-relaxed break-words ${
                                  isOutbound
                                    ? "bg-accent/15 text-foreground rounded-br-md"
                                    : "bg-muted text-foreground rounded-bl-md"
                                }`}
                              >
                                {looksLikeHtml(item.body) ? (
                                  <div
                                    className="prose prose-sm max-w-none dark:prose-invert"
                                    dangerouslySetInnerHTML={{ __html: item.body }}
                                  />
                                ) : (
                                  <Markdown
                                    content={item.body}
                                    className="text-sm leading-relaxed"
                                  />
                                )}
                              </div>
                            </div>
                          ) : activityType === "NOTE" ? (
                            <div className="mt-1 rounded-md border bg-muted/20 px-3 py-2">
                              <CrmNoteBody body={item.body} />
                            </div>
                          ) : (
                            <p className="text-sm text-muted-foreground whitespace-pre-wrap">
                              {item.body}
                            </p>
                          ))}
                        {isActivity && item.metadata && (
                          <div className="flex flex-wrap gap-2 mt-1">
                            {item.metadata.dueAt && (
                              <p className="text-xs text-muted-foreground mr-2">
                                {t("crm.timeline.duePrefix")}
                                {new Date(item.metadata.dueAt as string).toLocaleDateString(
                                  i18n.language
                                )}
                              </p>
                            )}
                            {item.metadata.outcome && (
                              <span className="text-xs bg-muted text-muted-foreground px-1.5 py-0.5 rounded">
                                {t(
                                  `crm.activity.outcomes.${String(item.metadata.outcome)
                                    .toLowerCase()
                                    .replace(/\s+/g, "")}`
                                )}
                              </span>
                            )}
                            {item.metadata.durationSeconds && (
                              <span className="text-xs text-muted-foreground flex items-center gap-1">
                                ⏱ {Math.round(Number(item.metadata.durationSeconds) / 60)}
                                {uiCopy("m")}
                              </span>
                            )}
                            {item.metadata.location && (
                              <span className="text-xs text-muted-foreground flex items-center gap-1">
                                📍 {String(item.metadata.location)}
                              </span>
                            )}
                          </div>
                        )}
                        {activityType === "NOTE" && <CrmNoteControls item={item} />}
                        {isStageChange && item.metadata?.toStageId && (
                          <p className="text-xs text-muted-foreground">
                            {t("crm.timeline.stage", {
                              stage: String(item.metadata.toStageId),
                            })}
                          </p>
                        )}
                      </div>
                      <time
                        dateTime={item.timestamp}
                        className="shrink-0 whitespace-nowrap text-xs text-muted-foreground"
                      >
                        {new Date(item.timestamp).toLocaleTimeString(i18n.language, {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </time>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
};
