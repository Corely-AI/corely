import { useTranslation } from "react-i18next";
import type {
  TimePeriodBlocker,
  TimePeriodEvent,
  TimePeriodStatus,
  TimePeriodView,
  TimePeriodWarning,
} from "@corely/contracts";
import { Alert, AlertDescription, AlertTitle, Badge } from "@corely/ui";
import { formatDateTime, formatDuration, formatWorkDate, statusOf } from "./working-time-format";

const statusVariant: Record<TimePeriodStatus, "muted" | "success" | "warning" | "danger"> = {
  open: "muted",
  approved: "success",
  returned: "warning",
  changedAfterApproval: "danger",
};

export function PeriodStatusBadge({ status }: { status: TimePeriodStatus }) {
  const { t } = useTranslation();
  return <Badge variant={statusVariant[status]}>{t(`workingTime.period.status.${status}`)}</Badge>;
}

export function BlockerText({ item, locale }: { item: TimePeriodBlocker; locale: string }) {
  const { t } = useTranslation();
  return (
    <>
      {item.workDate ? `${formatWorkDate(item.workDate, locale)}: ` : ""}
      {t(`workingTime.period.blocker.${item.code}`)}
    </>
  );
}

export function WarningText({ item, locale }: { item: TimePeriodWarning; locale: string }) {
  const { t } = useTranslation();
  return (
    <>
      {formatWorkDate(item.workDate, locale)}: {t(`workingTime.flag.${item.code}`)}
    </>
  );
}

export function PeriodEventText({ item, locale }: { item: TimePeriodEvent; locale: string }) {
  const { t } = useTranslation();
  const when = formatDateTime(item.at, locale);
  if (item.type === "reopened") {
    return (
      <>
        {t(`workingTime.period.history.reopened.${item.reasonCode ?? "sourceChanged"}`, { when })}
      </>
    );
  }
  return (
    <>
      {t(`workingTime.period.history.${item.type}`, { when, version: item.approvalVersion ?? "" })}
      {item.note ? ` — ${item.note}` : ""}
    </>
  );
}

/** Problem details body of a failed API request (HttpError keeps it as `body`). */
export function problemOf(error: unknown): { code?: string; data?: Record<string, unknown> } {
  const body =
    typeof error === "object" && error !== null && "body" in error
      ? (error as { body: unknown }).body
      : null;
  return typeof body === "object" && body !== null
    ? (body as { code?: string; data?: Record<string, unknown> })
    : {};
}

/** Explain a period command failure; 409 codes come from the server's Time:* problem codes. */
export function periodErrorKey(error: unknown): string {
  const status = statusOf(error);
  const code = problemOf(error).code ?? "";
  if (status === 403) {
    return code === "Time:OwnPeriod"
      ? "workingTime.period.error.ownPeriod"
      : "workingTime.period.error.forbidden";
  }
  if (status === 409) {
    switch (code) {
      case "Time:PeriodBlocked":
        return "workingTime.period.error.blocked";
      case "Time:PeriodWarningsNotAcknowledged":
        return "workingTime.period.error.warnings";
      case "Time:ExportNotReady":
        return "workingTime.exports.error.notReady";
      case "Time:ExportMixedTimeZones":
        return "workingTime.exports.error.mixedTimeZones";
      default:
        return "workingTime.period.error.changed";
    }
  }
  return "workingTime.saveFailed";
}

/** Period state for the employee's own month (My time). */
export function MyPeriodNotice({ period, locale }: { period: TimePeriodView; locale: string }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-2" data-testid="my-period">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">{t("workingTime.period.title")}:</span>
        <PeriodStatusBadge status={period.status} />
        {period.latestApproval && period.status === "approved" && (
          <span className="text-muted-foreground">
            {t("workingTime.period.approvedSummary", {
              when: formatDateTime(period.latestApproval.approvedAt, locale),
              worked: formatDuration(period.latestApproval.workedSeconds),
            })}
          </span>
        )}
      </div>
      {period.status === "returned" && (
        <Alert className="border-warning/50">
          <AlertTitle>{t("workingTime.period.returnedTitle")}</AlertTitle>
          <AlertDescription>
            {period.returnNote ?? t("workingTime.period.returnedNoNote")}
          </AlertDescription>
        </Alert>
      )}
      {period.status === "changedAfterApproval" && (
        <p className="text-sm text-muted-foreground">{t("workingTime.period.changedHintSelf")}</p>
      )}
    </div>
  );
}
