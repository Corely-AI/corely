import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Clock } from "lucide-react";
import {
  TimeMonthSchema,
  type RequestTimeCorrection,
  type TimeRecordView,
} from "@corely/contracts";
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  EmptyState,
  LoadingSkeleton,
} from "@corely/ui";
import { CorrectionDialog } from "./correction-dialog";
import { MyPeriodSection } from "./time-period-sections";
import { TimeDays } from "./time-days";
import { CorrectionHistory, FreshnessNotice, LoadError, MonthSwitcher } from "./time-shared";
import { useTimeCommand, useWorkingTimeScope } from "./use-working-time";
import { currentMonth, formatDuration, statusOf } from "./working-time-format";

type Dialog = { record: TimeRecordView | null; addForDate: string | null };

/** "My time": the employee's own records, flags, provenance and correction history. */
export function MyTimePage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const [params, setParams] = useSearchParams();
  const requested = TimeMonthSchema.safeParse(params.get("month"));
  const month = requested.success ? requested.data : currentMonth();
  const scope = useWorkingTimeScope();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const query = useQuery({
    queryKey: [...scope.queryKey, "me", month],
    queryFn: ({ signal }) => scope.requireClient().myMonth(month, signal),
    enabled: Boolean(scope.client),
    retry: (count, error) => statusOf(error) >= 500 && count < 1,
    meta: { persist: false },
  });
  const command = useTimeCommand(
    (body: RequestTimeCorrection, key: string) =>
      scope.requireClient().requestCorrection(body, key),
    scope.queryKey
  );
  const data = query.data;
  const setMonth = (value: string) => {
    const next = new URLSearchParams(params);
    next.set("month", value);
    setParams(next, { replace: true });
  };
  const submit = (body: RequestTimeCorrection) =>
    command.mutate(body, {
      onSuccess: () => {
        setDialog(null);
        setNotice(t("workingTime.correctionSent"));
      },
    });
  const commandError = command.error
    ? t(
        statusOf(command.error) === 409
          ? "workingTime.correctionConflict"
          : "workingTime.saveFailed"
      )
    : null;

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-h1 text-foreground">{t("workingTime.myTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("workingTime.mySubtitle")}</p>
        </div>
        <MonthSwitcher month={month} locale={locale} onChange={setMonth} />
      </div>
      {notice && (
        <Alert>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}
      {(query.isPending || (!scope.client && scope.loading)) && (
        <LoadingSkeleton label={t("workingTime.loading")} variant="list" />
      )}
      {query.isError && !data && (
        <LoadError error={query.error} onRetry={() => void query.refetch()} />
      )}
      {data && (
        <>
          <MyPeriodSection month={month} locale={locale} />
          <Card>
            <CardContent className="grid gap-4 p-4 sm:grid-cols-3 sm:p-5">
              <div>
                <p className="text-sm text-muted-foreground">{t("workingTime.worked")}</p>
                <p className="text-2xl font-semibold tabular-nums">
                  {formatDuration(data.workedSeconds)}
                </p>
              </div>
              <div>
                <p className="text-sm text-muted-foreground">{t("workingTime.breaks")}</p>
                <p className="text-2xl font-semibold tabular-nums">
                  {formatDuration(data.breakSeconds)}
                </p>
              </div>
              <div className="sm:text-right">
                <FreshnessNotice freshness={data.freshness} locale={locale} />
                {data.canCorrect && (
                  <Button
                    className="mt-2"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      command.reset();
                      setDialog({ record: null, addForDate: `${month}-01` });
                    }}
                  >
                    {t("workingTime.addMissing")}
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
          <p className="text-xs text-muted-foreground">
            {t("workingTime.timeZoneNote", { timeZone: data.timeZone })}
          </p>
          {data.days.length === 0 ? (
            <EmptyState
              icon={Clock}
              title={t("workingTime.emptyTitle")}
              description={t(data.linked ? "workingTime.emptyLinked" : "workingTime.emptyUnlinked")}
            />
          ) : (
            <TimeDays
              days={data.days}
              locale={locale}
              timeZone={data.timeZone}
              onCorrect={
                data.canCorrect
                  ? (record) => {
                      command.reset();
                      setDialog({ record, addForDate: null });
                    }
                  : undefined
              }
            />
          )}
          <CorrectionHistory
            corrections={data.corrections}
            locale={locale}
            timeZone={data.timeZone}
          />
        </>
      )}
      {dialog && data && (
        <CorrectionDialog
          record={dialog.record}
          addForDate={dialog.addForDate}
          timeZone={data.timeZone}
          pending={command.isPending}
          failed={commandError}
          onClose={() => setDialog(null)}
          onSubmit={submit}
        />
      )}
    </div>
  );
}
