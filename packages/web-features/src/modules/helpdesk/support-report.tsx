import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button, Input, Label, LoadingSkeleton } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import {
  SUPPORT_REPORT_MAX_DAYS,
  supportReportDays,
  SupportTicketCategorySchema,
  type SupportReport,
} from "@corely/contracts";
import type { HelpdeskClient } from "./helpdesk-client";
import {
  fill,
  formatInstant,
  helpdeskCopy,
  helpdeskErrorCode,
  localDate,
  statusOf,
  type HelpdeskCopy,
} from "./helpdesk-copy";
import { helpdeskKeys, useSupportReport, useSupportSettings } from "./helpdesk-queries";
import { DeniedPage } from "./ticket-list-shared";

const periodFigures = [
  "opened",
  "resolved",
  "respondedWithinTarget",
  "respondedAfterTarget",
  "awaitingWithinTarget",
  "awaitingOverdue",
] as const;
const nowFigures = ["openNow", "overdueNow", "unassignedNow"] as const;

function Figure({ label, help, value }: { label: string; help: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <dt className="text-sm font-medium">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold">{value}</dd>
      <dd className="mt-1 text-sm text-muted-foreground">{help}</dd>
    </div>
  );
}

function median(t: HelpdeskCopy, minutes: number | null) {
  return minutes === null
    ? t.noMedian
    : fill(t.duration, { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

function ReportFigures({
  t,
  locale,
  report,
}: {
  t: HelpdeskCopy;
  locale: string;
  report: SupportReport;
}) {
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        <time dateTime={report.generatedAt}>
          {fill(t.generatedAt, { time: formatInstant(report.generatedAt, locale, true) })}
        </time>
        {" · "}
        {fill(t.reportTargetHours, { hours: report.responseTargetHours })}
      </p>
      <section aria-labelledby="support-report-period" className="space-y-3">
        <h2 id="support-report-period" className="text-lg font-semibold">
          {t.periodHeading}
        </h2>
        <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {periodFigures.map((key) => (
            <Figure
              key={key}
              label={t.figures[key].label}
              help={t.figures[key].help}
              value={report[key]}
            />
          ))}
          <Figure
            label={t.figures.medianFirstResponse.label}
            help={t.figures.medianFirstResponse.help}
            value={median(t, report.medianFirstResponseMinutes)}
          />
        </dl>
      </section>
      <section aria-labelledby="support-report-category" className="space-y-3">
        <h2 id="support-report-category" className="text-lg font-semibold">
          {t.byCategoryHeading}
        </h2>
        <p className="text-sm text-muted-foreground">{t.byCategoryHelp}</p>
        <dl className="grid gap-2 rounded-lg border border-border bg-card p-4 text-sm sm:grid-cols-2">
          {SupportTicketCategorySchema.options.map((category) => (
            <div key={category} className="flex justify-between gap-3">
              <dt>{t.category[category]}</dt>
              <dd className="font-semibold">{report.openedByCategory[category] ?? 0}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section aria-labelledby="support-report-now" className="space-y-3">
        <h2 id="support-report-now" className="text-lg font-semibold">
          {t.nowHeading}
        </h2>
        <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {nowFigures.map((key) => (
            <Figure
              key={key}
              label={t.figures[key].label}
              help={t.figures[key].help}
              value={report[key]}
            />
          ))}
        </dl>
      </section>
    </div>
  );
}

function SettingsForm({
  t,
  client,
  scope,
}: {
  t: HelpdeskCopy;
  client: HelpdeskClient;
  scope: string;
}) {
  const queryClient = useQueryClient();
  const settings = useSupportSettings(client, scope);
  const [hours, setHours] = useState("");
  const [status, setStatus] = useState<"" | "saved" | "failed" | "invalid">("");
  const loaded = settings.data?.responseTargetHours;
  useEffect(() => {
    if (loaded !== undefined) {
      setHours(String(loaded));
    }
  }, [loaded]);
  const save = useMutation({
    mutationFn: (responseTargetHours: number) => client.saveSettings({ responseTargetHours }),
    meta: { persist: false },
    networkMode: "always",
    onSuccess: (saved) => {
      queryClient.setQueryData(helpdeskKeys.settings(scope), saved);
      void queryClient.invalidateQueries({ queryKey: [...helpdeskKeys.all(scope), "report"] });
      setStatus("saved");
    },
    onError: () => setStatus("failed"),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const value = Number(hours);
    if (!Number.isInteger(value) || value < 1 || value > 720) {
      setStatus("invalid");
      return;
    }
    setStatus("");
    save.mutate(value);
  }

  return (
    <section
      aria-labelledby="support-settings"
      className="max-w-xl space-y-3 rounded-lg border border-border bg-card p-4"
    >
      <h2 id="support-settings" className="text-lg font-semibold">
        {t.settingsTitle}
      </h2>
      {settings.isPending ? (
        <LoadingSkeleton label={t.loading} variant="list" />
      ) : settings.isError ? (
        <div className="space-y-3" role="alert">
          <p>{t.loadFailed}</p>
          <Button variant="outline" onClick={() => void settings.refetch()}>
            {t.retry}
          </Button>
        </div>
      ) : (
        <form className="space-y-3" onSubmit={submit} noValidate>
          <div className="grid gap-1">
            <Label htmlFor="support-target-hours">{t.settingsLabel}</Label>
            <Input
              id="support-target-hours"
              type="number"
              inputMode="numeric"
              min={1}
              max={720}
              step={1}
              className="max-w-40"
              value={hours}
              disabled={save.isPending}
              aria-describedby="support-target-hint"
              onChange={(event) => {
                setHours(event.target.value);
                setStatus("");
              }}
            />
            <p id="support-target-hint" className="text-sm text-muted-foreground">
              {t.settingsHint}
            </p>
          </div>
          {(status === "failed" || status === "invalid") && (
            <p role="alert" className="text-sm text-destructive">
              {status === "invalid" ? t.settingsInvalid : t.saveFailed}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={save.isPending}>
              {t.save}
            </Button>
            <span role="status" className="text-sm text-muted-foreground">
              {status === "saved" ? t.saved : ""}
            </span>
          </div>
        </form>
      )}
    </section>
  );
}

/** Queue-level counts for a period plus the response-target setting. */
export function SupportReportView({
  client,
  scope,
  locale = "en",
  basePath = "/support",
  today,
}: {
  client: HelpdeskClient;
  scope: string;
  locale?: string;
  basePath?: string;
  today?: Date;
}) {
  const t = helpdeskCopy(locale);
  const [from, setFrom] = useState(() => localDate(-29, today));
  const [to, setTo] = useState(() => localDate(0, today));
  const days = supportReportDays(from, to);
  const validPeriod = days >= 1 && days <= SUPPORT_REPORT_MAX_DAYS;
  const report = useSupportReport(client, scope, from, to);

  if (report.isError && [401, 403].includes(statusOf(report.error))) {
    return <DeniedPage t={t} title={t.reportTitle} />;
  }
  return (
    <PageLayout>
      <PageHeader
        title={t.reportTitle}
        subtitle={t.reportIntro}
        back={{ label: t.back, to: `${basePath}/queue` }}
      />
      <p className="max-w-3xl rounded-lg border border-border bg-muted/50 p-3 text-sm" role="note">
        {t.reportNote}
      </p>
      <form
        aria-label={t.periodLabel}
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => event.preventDefault()}
      >
        <div className="grid gap-1">
          <Label htmlFor="support-report-from">{t.periodFrom}</Label>
          <Input
            id="support-report-from"
            type="date"
            value={from}
            max={to}
            onChange={(event) => setFrom(event.target.value)}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="support-report-to">{t.periodTo}</Label>
          <Input
            id="support-report-to"
            type="date"
            value={to}
            min={from}
            onChange={(event) => setTo(event.target.value)}
          />
        </div>
      </form>
      {!validPeriod ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {days > SUPPORT_REPORT_MAX_DAYS
            ? fill(t.periodTooLong, { days: SUPPORT_REPORT_MAX_DAYS })
            : t.periodInvalid}
        </p>
      ) : report.isPending || (report.isError && report.isFetching) ? (
        <LoadingSkeleton label={t.loading} variant="list" withHeading />
      ) : report.isError &&
        helpdeskErrorCode(report.error) === "Helpdesk:REPORT_PERIOD_TOO_LARGE" ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {t.periodTooManyTickets}
        </p>
      ) : report.isError ? (
        <div className="space-y-3" role="alert">
          <p>{t.loadFailed}</p>
          <Button variant="outline" onClick={() => void report.refetch()}>
            {t.retry}
          </Button>
        </div>
      ) : (
        <ReportFigures t={t} locale={locale} report={report.data} />
      )}
      <SettingsForm t={t} client={client} scope={scope} />
    </PageLayout>
  );
}
