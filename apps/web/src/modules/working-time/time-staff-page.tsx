import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowLeft, Clock } from "lucide-react";
import { TimeMonthSchema } from "@corely/contracts";
import { Button, Card, CardContent, EmptyState, LoadingSkeleton } from "@corely/ui";
import { TimeDays } from "./time-days";
import { PeriodReviewCard } from "./period-review-card";
import { CorrectionHistory, FreshnessNotice, LoadError, MonthSwitcher } from "./time-shared";
import { useWorkingTimeScope } from "./use-working-time";
import { currentMonth, formatDuration, statusOf } from "./working-time-format";

/** Read-only staff month for reviewers: effective values, originals, flags and correction history. */
export function TimeStaffPage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const { staffId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const requested = TimeMonthSchema.safeParse(params.get("month"));
  const month = requested.success ? requested.data : currentMonth();
  const scope = useWorkingTimeScope();
  const query = useQuery({
    queryKey: [...scope.queryKey, "staff", staffId, month],
    queryFn: ({ signal }) => scope.requireClient().staffMonth(staffId, month, signal),
    enabled: Boolean(scope.client && staffId),
    retry: (count, error) => statusOf(error) >= 500 && count < 1,
    meta: { persist: false },
  });
  const data = query.data;
  const setMonth = (value: string) => {
    const next = new URLSearchParams(params);
    next.set("month", value);
    setParams(next, { replace: true });
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-4 sm:p-6 lg:p-8">
      <Button asChild variant="ghost" size="sm" className="-ml-2">
        <Link to={`/time/review?month=${month}`}>
          <ArrowLeft className="mr-1 h-4 w-4" />
          {t("workingTime.backToReview")}
        </Link>
      </Button>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-h1 text-foreground">
            {data?.staff.displayName ?? t("workingTime.reviewTitle")}
          </h1>
          <p className="text-sm text-muted-foreground">{t("workingTime.staffSubtitle")}</p>
        </div>
        <MonthSwitcher month={month} locale={locale} onChange={setMonth} />
      </div>
      {(query.isPending || (!scope.client && scope.loading)) && (
        <LoadingSkeleton label={t("workingTime.loading")} variant="list" />
      )}
      {query.isError && !data && (
        <LoadError error={query.error} onRetry={() => void query.refetch()} />
      )}
      {data && (
        <>
          <PeriodReviewCard
            staffId={staffId}
            staffName={data.staff.displayName}
            month={month}
            locale={locale}
          />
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
              description={t(
                data.linked ? "workingTime.emptyLinked" : "workingTime.emptyStaffUnlinked"
              )}
            />
          ) : (
            <TimeDays days={data.days} locale={locale} timeZone={data.timeZone} />
          )}
          <CorrectionHistory
            corrections={data.corrections}
            locale={locale}
            timeZone={data.timeZone}
          />
        </>
      )}
    </div>
  );
}
