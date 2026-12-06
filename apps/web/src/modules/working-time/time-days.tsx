import { useTranslation } from "react-i18next";
import { Badge, Button, Card, CardContent } from "@corely/ui";
import type { TimeDay, TimeInterval, TimeRecordView } from "@corely/contracts";
import {
  flagKey,
  flagVariant,
  formatClock,
  formatDuration,
  formatWorkDate,
  typeKey,
} from "./working-time-format";

function Range({
  interval,
  locale,
  timeZone,
}: {
  interval: TimeInterval;
  locale: string;
  timeZone: string;
}) {
  const { t } = useTranslation();
  return (
    <span className="tabular-nums">
      {formatClock(interval.startAt, locale, timeZone)}–
      {interval.endAt ? formatClock(interval.endAt, locale, timeZone) : t("workingTime.running")}
    </span>
  );
}

function RecordRow({
  record,
  locale,
  timeZone,
  onCorrect,
}: {
  record: TimeRecordView;
  locale: string;
  timeZone: string;
  onCorrect?: (record: TimeRecordView) => void;
}) {
  const { t } = useTranslation();
  const changed =
    record.original &&
    (record.original.startAt !== record.effective.startAt ||
      record.original.endAt !== record.effective.endAt ||
      record.original.type !== record.effective.type);
  const voided = record.flags.includes("voided");
  return (
    <li className="flex flex-col gap-2 border-t border-border py-3 first:border-t-0 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
          <span className={voided ? "line-through text-muted-foreground" : undefined}>
            <Range interval={record.effective} locale={locale} timeZone={timeZone} />
          </span>
          <Badge variant={record.effective.type === "REGULAR" ? "accent" : "muted"}>
            {t(typeKey(record.effective.type))}
          </Badge>
          {record.durationSeconds !== null && (
            <span className="text-muted-foreground tabular-nums">
              {formatDuration(record.durationSeconds)}
            </span>
          )}
          {record.corrected && <Badge variant="success">{t("workingTime.corrected")}</Badge>}
        </div>
        {changed && record.original && (
          <p className="text-xs text-muted-foreground">
            {t("workingTime.originalValue")}{" "}
            <Range interval={record.original} locale={locale} timeZone={timeZone} /> ·{" "}
            {t(typeKey(record.original.type))}
          </p>
        )}
        {record.flags.length > 0 && (
          <ul className="flex flex-wrap gap-1" aria-label={t("workingTime.flags")}>
            {record.flags.map((flag) => (
              <li key={flag}>
                <Badge variant={flagVariant(flag)}>{t(flagKey(flag))}</Badge>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">
          {record.source
            ? t("workingTime.sourceClockify", {
                revision: record.source.revision,
                total: record.source.revisionCount,
              })
            : t("workingTime.sourceManual")}
          {record.description ? ` · ${record.description}` : ""}
        </p>
      </div>
      {onCorrect && !voided && (
        <div className="shrink-0">
          {record.pendingCorrectionId ? (
            <Badge variant="outline">{t("workingTime.correctionPending")}</Badge>
          ) : (
            <Button size="sm" variant="outline" onClick={() => onCorrect(record)}>
              {t("workingTime.requestCorrection")}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

/** Day cards with worked/break totals; flags and provenance stay visible on every record. */
export function TimeDays({
  days,
  locale,
  timeZone,
  onCorrect,
}: {
  days: TimeDay[];
  locale: string;
  timeZone: string;
  onCorrect?: (record: TimeRecordView) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3">
      {days.map((day) => (
        <Card key={day.workDate}>
          <CardContent className="p-4">
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-semibold">{formatWorkDate(day.workDate, locale)}</h3>
              <p className="text-sm text-muted-foreground tabular-nums">
                {t("workingTime.workedShort", { value: formatDuration(day.workedSeconds) })} ·{" "}
                {t("workingTime.breakShort", { value: formatDuration(day.breakSeconds) })}
              </p>
            </div>
            <ul>
              {day.records.map((record) => (
                <RecordRow
                  key={record.id}
                  record={record}
                  locale={locale}
                  timeZone={timeZone}
                  onCorrect={onCorrect}
                />
              ))}
            </ul>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
