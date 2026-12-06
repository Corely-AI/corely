import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Alert, AlertDescription, Badge, Button, Card, CardContent } from "@corely/ui";
import type { TimeCorrectionView, TimeFreshness } from "@corely/contracts";
import {
  formatClock,
  instantToWallTime,
  formatDateTime,
  formatMonth,
  formatWorkDate,
  shiftMonth,
  statusOf,
  syncErrorKey,
  typeKey,
} from "./working-time-format";

export function MonthSwitcher({
  month,
  locale,
  onChange,
}: {
  /** Undefined until the API has answered with the workspace's current month. */
  month: string | undefined;
  locale: string;
  onChange: (month: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-1" role="group" aria-label={t("workingTime.month")}>
      <Button
        variant="outline"
        size="icon"
        aria-label={t("workingTime.previousMonth")}
        disabled={!month}
        onClick={() => month && onChange(shiftMonth(month, -1))}
      >
        <ChevronLeft className="h-4 w-4" />
      </Button>
      <span className="min-w-36 text-center text-sm font-medium" aria-live="polite">
        {month ? formatMonth(month, locale) : ""}
      </span>
      <Button
        variant="outline"
        size="icon"
        aria-label={t("workingTime.nextMonth")}
        disabled={!month}
        onClick={() => month && onChange(shiftMonth(month, 1))}
      >
        <ChevronRight className="h-4 w-4" />
      </Button>
    </div>
  );
}

/** Source freshness: last successful sync, last attempt, partial reads and the last error. */
export function FreshnessNotice({
  freshness,
  locale,
}: {
  freshness: TimeFreshness;
  locale: string;
}) {
  const { t } = useTranslation();
  const problem =
    freshness.connectionStatus === "invalid"
      ? t("workingTime.connectionInvalid")
      : freshness.partial
        ? t("workingTime.syncPartial")
        : freshness.lastError
          ? t(syncErrorKey(freshness.lastError))
          : null;
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">
        {freshness.connectionStatus === "none"
          ? t("workingTime.noSource")
          : freshness.lastSuccessfulSyncAt
            ? t("workingTime.lastSynced", {
                value: formatDateTime(freshness.lastSuccessfulSyncAt, locale),
              })
            : t("workingTime.neverSynced")}
      </p>
      {problem && (
        <Alert variant="destructive">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

const statusVariant = { pending: "warning", approved: "success", rejected: "muted" } as const;

export function CorrectionSummary({
  correction,
  locale,
  timeZone,
}: {
  correction: TimeCorrectionView;
  locale: string;
  timeZone: string;
}) {
  const { t } = useTranslation();
  const day = (instant: string) => instantToWallTime(instant, timeZone).slice(0, 10);
  const showDates =
    correction.original &&
    correction.proposed &&
    day(correction.original.startAt) !== day(correction.proposed.startAt);
  const range = (value: TimeCorrectionView["proposed"]) => {
    if (!value) {
      return t("workingTime.voidValue");
    }
    const start = showDates
      ? formatDateTime(value.startAt, locale, timeZone)
      : formatClock(value.startAt, locale, timeZone);
    const end = value.endAt
      ? day(value.endAt) !== day(value.startAt)
        ? formatDateTime(value.endAt, locale, timeZone)
        : formatClock(value.endAt, locale, timeZone)
      : t("workingTime.running");
    return `${start}–${end} · ${t(typeKey(value.type))}`;
  };
  return (
    <div className="space-y-1 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={statusVariant[correction.status]}>
          {t(`workingTime.status.${correction.status}`)}
        </Badge>
        <span className="font-medium">{t(`workingTime.kind.${correction.kind}`)}</span>
        {correction.workDate && (
          <span className="text-muted-foreground">
            {formatWorkDate(correction.workDate, locale)}
          </span>
        )}
      </div>
      <p>
        {correction.original ? (
          <>
            <span className="text-muted-foreground">{range(correction.original)}</span> →{" "}
          </>
        ) : null}
        <span>{range(correction.proposed)}</span>
      </p>
      {correction.reason !== null && (
        <p>
          <span className="text-muted-foreground">{t("workingTime.reason")}: </span>
          {correction.reason}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {t("workingTime.requestedAt", { value: formatDateTime(correction.requestedAt, locale) })}
        {correction.decidedAt &&
          ` · ${t("workingTime.decidedAt", { value: formatDateTime(correction.decidedAt, locale) })}`}
      </p>
      {correction.decisionNote && (
        <p className="text-xs">
          <span className="text-muted-foreground">{t("workingTime.decisionNote")}: </span>
          {correction.decisionNote}
        </p>
      )}
    </div>
  );
}

export function CorrectionHistory({
  corrections,
  locale,
  timeZone,
}: {
  corrections: TimeCorrectionView[];
  locale: string;
  timeZone: string;
}) {
  const { t } = useTranslation();
  return (
    <section className="space-y-3" aria-labelledby="time-correction-history">
      <h2 id="time-correction-history" className="text-lg font-semibold">
        {t("workingTime.correctionHistory")}
      </h2>
      {corrections.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("workingTime.noCorrections")}</p>
      ) : (
        <Card>
          <CardContent className="divide-y divide-border p-0">
            {corrections.map((correction) => (
              <div key={correction.id} className="p-4">
                <CorrectionSummary correction={correction} locale={locale} timeZone={timeZone} />
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </section>
  );
}

/** Inline load error with retry; 403 and 404 explain access instead of rendering an empty view. */
export function LoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation();
  const status = statusOf(error);
  return (
    <Card>
      <CardContent className="space-y-3 p-5">
        <p role="alert">
          {t(
            status === 403
              ? "workingTime.accessDenied"
              : status === 404
                ? "workingTime.noStaffProfile"
                : "workingTime.loadFailed"
          )}
        </p>
        {status !== 403 && status !== 404 && (
          <Button variant="outline" onClick={onRetry}>
            {t("workingTime.retry")}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
