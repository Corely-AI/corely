import { useTranslation } from "react-i18next";
import {
  LoadingSkeleton,
  Skeleton,
  Card,
  CardContent,
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableCell,
  TableRow,
} from "@corely/ui";
import type { CrmOperationalReport } from "@corely/contracts";
export function CrmReportLoading() {
  const { t } = useTranslation();
  return (
    <LoadingSkeleton label={t("common.loading")}>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="space-y-4 rounded-lg border bg-card p-5">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-8 w-1/3" />
          </div>
        ))}
      </div>
      <Skeleton className="mt-6 h-40 w-full" />
    </LoadingSkeleton>
  );
}
export function CrmReportMetrics({ report }: { report: CrmOperationalReport }) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  const percent = new Intl.NumberFormat(i18n.language, {
    style: "percent",
    maximumFractionDigits: 1,
  });
  const metrics = ["created", "won", "lost", "currentOpen", "overdueTasks", "winRate"] as const;
  const amount = (
    row: CrmOperationalReport["currencies"][number],
    metric: "created" | "won" | "lost" | "currentOpen"
  ) => {
    const value = row[metric];
    let formatted = t("crm.reports.unavailable");
    if (value.valueCents !== null && !value.overflow) {
      try {
        formatted = new Intl.NumberFormat(i18n.language, {
          style: "currency",
          currency: row.currency,
        }).format(value.valueCents / 100);
      } catch {
        formatted = number.format(value.valueCents / 100) + " " + row.currency;
      }
    }
    return (
      <>
        <span className="whitespace-nowrap tabular-nums">{formatted}</span>
        {value.missingAmounts > 0 && (
          <span className="block text-xs text-muted-foreground">
            {t("crm.reports.missing", { count: value.missingAmounts })}
          </span>
        )}
      </>
    );
  };
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {metrics.map((metric) => (
          <Card key={metric}>
            <CardContent className="space-y-2 p-5">
              <h2 className="text-sm text-muted-foreground">{t("crm.reports." + metric)}</h2>
              <p className="text-2xl font-semibold tabular-nums">
                {metric === "winRate"
                  ? report.totals.winRate === null
                    ? "—"
                    : percent.format(report.totals.winRate)
                  : number.format(report.totals[metric])}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>
      <section className="space-y-3" aria-labelledby="report-currencies">
        <h2 id="report-currencies" className="text-lg font-semibold">
          {t("crm.reports.values")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("crm.reports.valuesHelp")}</p>
        {report.currencies.length ? (
          <div
            tabIndex={0}
            aria-label={t("crm.reports.values")}
            data-testid="report-currency-scroll"
            className="overflow-x-auto rounded-lg border focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring [&>div]:overflow-visible"
          >
            <Table>
              <caption className="sr-only">{t("crm.reports.values")}</caption>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("crm.reports.currency")}</TableHead>
                  {(["created", "won", "lost", "currentOpen"] as const).map((metric) => (
                    <TableHead key={metric}>{t("crm.reports." + metric)}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.currencies.map((row) => (
                  <TableRow key={row.currency}>
                    <TableCell className="font-medium">
                      {row.currency === "INVALID" ? t("crm.reports.unknownCurrency") : row.currency}
                    </TableCell>
                    {(["created", "won", "lost", "currentOpen"] as const).map((metric) => (
                      <TableCell key={metric}>{amount(row, metric)}</TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("crm.reports.noValues")}</p>
        )}
      </section>
      <section className="space-y-3" aria-labelledby="report-stages">
        <h2 id="report-stages" className="text-lg font-semibold">
          {t("crm.reports.stages")}
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {report.stages.map((stage) => (
            <div
              key={stage.id}
              className="flex items-start justify-between gap-3 rounded-lg border bg-card p-4"
            >
              <span className="min-w-0 break-words text-sm">{stage.name}</span>
              <span className="font-semibold tabular-nums">{number.format(stage.currentOpen)}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
