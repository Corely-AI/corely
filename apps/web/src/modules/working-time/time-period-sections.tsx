import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { LoadingSkeleton } from "@corely/ui";
import { useTimePeriodScope } from "./time-period-api";
import { MyPeriodNotice, PeriodStatusBadge } from "./time-period-shared";
import { LoadError } from "./time-shared";
import { statusOf } from "./working-time-format";

/** Own period state on My time; hidden when the employee has no staff profile. */
export function MyPeriodSection({ month, locale }: { month: string; locale: string }) {
  const { t } = useTranslation();
  const scope = useTimePeriodScope();
  const query = useQuery({
    queryKey: [...scope.queryKey, "me", "period", month],
    queryFn: ({ signal }) => scope.requirePeriods().myPeriod(month, signal),
    enabled: Boolean(scope.periods),
    retry: (count, error) => statusOf(error) >= 500 && count < 1,
    meta: { persist: false },
  });
  if (query.isPending) {
    return <LoadingSkeleton label={t("workingTime.loading")} variant="list" />;
  }
  if (query.isError) {
    // 403/404 are already explained by the month view itself.
    return [403, 404].includes(statusOf(query.error)) ? null : (
      <LoadError error={query.error} onRetry={() => void query.refetch()} />
    );
  }
  return <MyPeriodNotice period={query.data} locale={locale} />;
}

/** Period state badge in the staff overview; one shared request per month. */
export function StaffPeriodBadge({ staffId, month }: { staffId: string; month: string }) {
  const scope = useTimePeriodScope();
  const query = useQuery({
    queryKey: [...scope.queryKey, "periods", month],
    queryFn: ({ signal }) => scope.requirePeriods().list(month, signal),
    enabled: Boolean(scope.periods),
    retry: false,
    meta: { persist: false },
  });
  if (!query.data) {
    return null;
  }
  const item = query.data.items.find((value) => value.staffId === staffId);
  return <PeriodStatusBadge status={item?.status ?? "open"} />;
}
