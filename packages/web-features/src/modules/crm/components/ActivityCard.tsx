import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import type { FC } from "react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@corely/ui";
import type { ActivityDto } from "@corely/contracts";
import { ActivityTypeIcon } from "./ActivityTypeIcon";
import { Badge, Button } from "@corely/ui";
import { useTranslation } from "react-i18next";

interface ActivityCardProps {
  activity: ActivityDto;
  onClick?: () => void;
  onComplete?: () => void;
  completing?: boolean;
}

const stripHtml = (value: string) =>
  value
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export const ActivityCard: FC<ActivityCardProps> = ({
  activity,
  onClick,
  onComplete,
  completing,
}) => {
  const uiCopy = useUiCopy("ui.crm-activitycard");
  const { t, i18n } = useTranslation();
  const bodyPreview = activity.body ? stripHtml(activity.body) : "";
  const statusColor =
    activity.status === "COMPLETED"
      ? "bg-success/10 text-foreground"
      : activity.status === "CANCELED"
        ? "bg-muted text-foreground"
        : "bg-accent/10 text-foreground";

  return (
    <Card
      className="cursor-pointer hover:shadow-md transition-shadow"
      onClick={onClick}
      data-testid={`crm-activities-row-${activity.id}`}
    >
      <CardHeader>
        <div className="flex items-start gap-3">
          <ActivityTypeIcon type={activity.type} className="w-5 h-5 mt-1" />
          <div className="flex-1">
            <CardTitle className="text-base">{activity.subject}</CardTitle>
            <CardDescription className="flex items-center gap-2 mt-1">
              <Badge variant="secondary" className={statusColor}>
                {t(`crm.activity.statuses.${activity.status.toLowerCase()}`)}
              </Badge>
              {activity.dueAt && (
                <span>
                  {t("crm.activity.due", {
                    date: new Date(activity.dueAt).toLocaleDateString(i18n.language),
                  })}
                </span>
              )}
            </CardDescription>
          </div>
          {onComplete && (
            <Button
              variant="outline"
              size="sm"
              disabled={completing}
              onClick={(event) => {
                event.stopPropagation();
                onComplete();
              }}
            >
              {t("crm.activity.complete")}
            </Button>
          )}
        </div>
      </CardHeader>
      {activity.body && (
        <CardContent>
          <p className="text-sm text-muted-foreground line-clamp-3 mb-2">{bodyPreview}</p>

          <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
            {activity.outcome && (
              <span className="bg-muted px-2 py-1 rounded-md font-medium text-muted-foreground">
                {uiCopy("outcome") + " "}
                {activity.outcome}
              </span>
            )}
            {activity.durationSeconds && (
              <span className="flex items-center gap-1">
                ⏱ {Math.round(activity.durationSeconds / 60)}
                {" " + uiCopy("min")}
              </span>
            )}
            {activity.location && (
              <span className="flex items-center gap-1">📍 {activity.location}</span>
            )}
          </div>
        </CardContent>
      )}
    </Card>
  );
};
