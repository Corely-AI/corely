import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FileDown, History } from "lucide-react";
import {
  TIME_EXPORT_MAX_PERIODS,
  type CreateTimeExport,
  type TimeExportBatch,
  type TimeExportOverview,
} from "@corely/contracts";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  Checkbox,
  EmptyState,
  Label,
  LoadingSkeleton,
} from "@corely/ui";
import { TimeExportConfirmation } from "./time-export-confirmation";
import { ExportBatches } from "./time-export-batches";
import { saveCsv, useTimePeriodScope } from "./time-period-api";
import { PeriodStatusBadge, periodErrorKey } from "./time-period-shared";
import { LoadError, MonthSwitcher } from "./time-shared";
import { useRequestedMonth, useTimeCommand } from "./use-working-time";
import { formatDateTime, formatDuration, formatMonth, statusOf } from "./working-time-format";

type Ready = TimeExportOverview["ready"][number];

type Offset = NonNullable<TimeExportOverview["notReady"][number]["offset"]>;

const companionIds = (items: Ready[]) => {
  const selected = new Set(items.map(({ snapshotId }) => snapshotId));
  return [
    ...new Set(
      items
        .flatMap((item) => item.reconciliation?.map(({ snapshotId }) => snapshotId) ?? [])
        .filter((id) => !selected.has(id))
    ),
  ].sort();
};

function ReadyList({
  items,
  selected,
  locale,
  onToggle,
}: {
  items: Ready[];
  selected: string[];
  locale: string;
  onToggle: (snapshotId: string, checked: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <Card>
      <CardContent className="divide-y divide-border p-0">
        {items.map((item) => (
          <div key={item.snapshotId} className="flex items-start gap-3 p-4">
            <Checkbox
              id={`time-export-${item.snapshotId}`}
              checked={selected.includes(item.snapshotId)}
              onCheckedChange={(value) => onToggle(item.snapshotId, value === true)}
            />
            <Label
              htmlFor={`time-export-${item.snapshotId}`}
              className="min-w-0 flex-1 space-y-1 font-normal"
            >
              <span className="flex flex-wrap items-center gap-2 font-medium">
                {item.staffName}
                {item.kind === "adjustment" && (
                  <Badge variant="warning">{t("workingTime.exports.adjustment")}</Badge>
                )}
              </span>
              <span className="block text-sm text-muted-foreground tabular-nums">
                {t("workingTime.exports.readyMeta", {
                  worked: formatDuration(item.workedSeconds),
                  breaks: formatDuration(item.breakSeconds),
                  version: item.approvalVersion,
                  when: formatDateTime(item.approvedAt, locale),
                })}
              </span>
              {item.kind === "adjustment" && (
                <span className="block text-sm text-muted-foreground">
                  {t(
                    item.attributionOnly
                      ? "workingTime.exports.attributionOnly"
                      : "workingTime.exports.adjustmentHint"
                  )}
                </span>
              )}
            </Label>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

/**
 * "Time exports": approved periods ready for payroll, staff still blocking the month, and the
 * immutable batch history. The server revalidates every selected snapshot when a batch is created.
 */
export function TimeExportsPage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const { requested, setMonth: selectMonth } = useRequestedMonth();
  const scope = useTimePeriodScope();
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmation, setConfirmation] = useState<{
    month: string;
    scope: string;
    items: Ready[];
    offset?: Offset;
  } | null>(null);
  const [created, setCreated] = useState<TimeExportBatch | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const overview = useQuery({
    queryKey: [...scope.queryKey, "exports", requested ?? "current"],
    queryFn: ({ signal }) => scope.requirePeriods().exports(requested, signal),
    enabled: Boolean(scope.periods),
    retry: (count, error) => statusOf(error) >= 500 && count < 1,
    meta: { persist: false },
  });
  const command = useTimeCommand(
    (body: CreateTimeExport, key: string) => scope.requirePeriods().createExport(body, key),
    scope.queryKey
  );
  const data = overview.data;
  const month = data?.month ?? requested;
  const readyIds = (data?.ready ?? []).map((item) => item.snapshotId).join(",");

  // Preselect every ready period (up to the batch limit) whenever the ready list changes.
  useEffect(() => {
    setSelected(readyIds ? readyIds.split(",").slice(0, TIME_EXPORT_MAX_PERIODS) : []);
  }, [readyIds]);

  const setMonth = (value: string) => {
    selectMonth(value);
    setConfirmation(null);
    setCreated(null);
    command.reset();
  };
  const download = async (batch: Pick<TimeExportBatch, "id" | "month">) => {
    setDownloading(batch.id);
    setDownloadFailed(false);
    try {
      const blob = await scope.requirePeriods().downloadCsv(batch.id);
      saveCsv(blob, `corely-time-${batch.month}-${batch.id}.csv`);
    } catch {
      setDownloadFailed(true);
    } finally {
      setDownloading(null);
    }
  };
  const chosen = (data?.ready ?? []).filter((item) => selected.includes(item.snapshotId));
  const tooMany = chosen.length + companionIds(chosen).length > TIME_EXPORT_MAX_PERIODS;
  const scopeKey = JSON.stringify(scope.queryKey);
  const confirmationStale =
    confirmation !== null &&
    (confirmation.month !== data?.month ||
      confirmation.scope !== scopeKey ||
      (confirmation.offset &&
        !data?.notReady.some(
          ({ offset }) =>
            offset?.snapshotId === confirmation.offset?.snapshotId &&
            offset?.previousBatchId === confirmation.offset?.previousBatchId
        )) ||
      confirmation.items.some(
        (item) =>
          !data?.ready.some(
            (ready) =>
              ready.snapshotId === item.snapshotId &&
              JSON.stringify(companionIds([ready])) === JSON.stringify(companionIds([item]))
          )
      ));

  const confirmedOffset = confirmation?.offset;
  const confirmedCompanions = confirmation ? companionIds(confirmation.items) : [];

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-h1 text-foreground">{t("workingTime.exports.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("workingTime.exports.subtitle")}</p>
        </div>
        <MonthSwitcher month={month} locale={locale} onChange={setMonth} />
      </div>
      {created && (
        <Alert>
          <AlertDescription className="flex flex-wrap items-center gap-3">
            {t("workingTime.exports.created", { sequence: created.sequence })}
            <Button
              size="sm"
              variant="outline"
              disabled={downloading === created.id}
              onClick={() => void download(created)}
            >
              {t("workingTime.exports.download")}
            </Button>
            {created.relatedBatches?.map((batch) => (
              <Button
                key={batch.id}
                size="sm"
                variant="outline"
                disabled={downloading === batch.id}
                onClick={() => void download(batch)}
              >
                {t("workingTime.exports.downloadRelated", {
                  month: formatMonth(batch.month, locale),
                })}
              </Button>
            ))}
          </AlertDescription>
        </Alert>
      )}
      {(overview.isPending || (!scope.periods && scope.loading)) && (
        <LoadingSkeleton label={t("workingTime.loading")} variant="list" />
      )}
      {overview.isError && !data && (
        <LoadError error={overview.error} onRetry={() => void overview.refetch()} />
      )}
      {data && (
        <>
          <p className="text-sm text-muted-foreground">
            {t("workingTime.timeZoneNote", { timeZone: data.timeZone })}
          </p>
          <section className="space-y-3" aria-labelledby="time-ready-heading">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 id="time-ready-heading" className="text-lg font-semibold">
                {t("workingTime.exports.readyTitle")}
              </h2>
              {data.ready.length > 0 && (
                <Button
                  disabled={chosen.length === 0 || tooMany || command.isPending}
                  onClick={() => {
                    command.reset();
                    setConfirmation({ month: data.month, scope: scopeKey, items: chosen });
                  }}
                >
                  <FileDown className="mr-1 h-4 w-4" />
                  {t("workingTime.exports.createCount", { total: chosen.length })}
                </Button>
              )}
            </div>
            {tooMany && (
              <Alert variant="destructive">
                <AlertDescription>
                  {t("workingTime.exports.tooMany", { total: TIME_EXPORT_MAX_PERIODS })}
                </AlertDescription>
              </Alert>
            )}
            {data.ready.length === 0 ? (
              <EmptyState
                icon={FileDown}
                title={t("workingTime.exports.nothingReadyTitle")}
                description={
                  data.notReady.some((item) => item.blockedByMonths?.length)
                    ? undefined
                    : t("workingTime.exports.nothingReady")
                }
              />
            ) : (
              <ReadyList
                items={data.ready}
                selected={selected}
                locale={locale}
                onToggle={(id, checked) =>
                  setSelected((current) =>
                    checked ? [...new Set([...current, id])] : current.filter((v) => v !== id)
                  )
                }
              />
            )}
          </section>
          {data.notReady.length > 0 && (
            <section className="space-y-3" aria-labelledby="time-not-ready-heading">
              <h2 id="time-not-ready-heading" className="text-lg font-semibold">
                {t("workingTime.exports.notReadyTitle")}
              </h2>
              <Card>
                <CardContent className="divide-y divide-border p-0">
                  {data.notReady.map((item) => (
                    <div
                      key={item.staffId}
                      className="flex flex-wrap items-center justify-between gap-2 p-4"
                    >
                      <Link
                        className="font-medium text-primary hover:underline"
                        to={`/time/review/${encodeURIComponent(item.staffId)}?month=${data.month}`}
                      >
                        {item.staffName}
                      </Link>
                      {item.blockedByPeriods?.length ? (
                        <p className="text-sm text-muted-foreground">
                          {t("workingTime.exports.waitingFor")}{" "}
                          {item.blockedByPeriods.map(({ staffId, staffName, month }) => (
                            <Link
                              key={`${staffId}:${month}`}
                              className="mr-2 font-medium text-primary underline"
                              to={`/time/review/${encodeURIComponent(staffId)}?month=${encodeURIComponent(month)}`}
                            >
                              {staffName} · {formatMonth(month, locale)}
                            </Link>
                          ))}
                        </p>
                      ) : (
                        !!item.blockedByMonths?.length && (
                          <p className="text-sm text-muted-foreground">
                            {t("workingTime.exports.waitingFor")}{" "}
                            {item.blockedByMonths.map((month) => (
                              <Link
                                key={month}
                                className="mr-2 font-medium text-primary underline"
                                to={`/time/exports?month=${encodeURIComponent(month)}`}
                              >
                                {formatMonth(month, locale)}
                              </Link>
                            ))}
                          </p>
                        )
                      )}
                      <PeriodStatusBadge status={item.status} />
                      {item.offset && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            command.reset();
                            setConfirmation({
                              month: data.month,
                              scope: scopeKey,
                              items: [],
                              offset: item.offset,
                            });
                          }}
                        >
                          {t("workingTime.exports.offset")}
                        </Button>
                      )}
                    </div>
                  ))}
                </CardContent>
              </Card>
            </section>
          )}
          {data.unchanged.length > 0 && (
            <section className="space-y-3" aria-labelledby="time-unchanged-heading">
              <h2 id="time-unchanged-heading" className="text-lg font-semibold">
                {t("workingTime.exports.unchangedTitle")}
              </h2>
              <p className="text-sm text-muted-foreground">
                {t("workingTime.exports.unchangedHint")}
              </p>
              <Card>
                <CardContent className="divide-y divide-border p-0">
                  {data.unchanged.map((item) => {
                    const batch = data.batches.find((entry) => entry.id === item.exportedBatchId);
                    return (
                      <div
                        key={item.snapshotId}
                        className="flex flex-wrap items-center justify-between gap-2 p-4"
                      >
                        <Link
                          className="font-medium text-primary hover:underline"
                          to={`/time/review/${encodeURIComponent(item.staffId)}?month=${data.month}`}
                        >
                          {item.staffName}
                        </Link>
                        <span className="text-sm text-muted-foreground">
                          {t("workingTime.exports.unchangedMeta", {
                            version: item.approvalVersion,
                            sequence: batch?.sequence ?? "?",
                          })}
                        </span>
                      </div>
                    );
                  })}
                </CardContent>
              </Card>
            </section>
          )}
          <section className="space-y-3" aria-labelledby="time-batches-heading">
            <h2 id="time-batches-heading" className="text-lg font-semibold">
              {t("workingTime.exports.batchesTitle")}
            </h2>
            {data.batches.length === 0 ? (
              <EmptyState
                icon={History}
                title={t("workingTime.exports.noBatchesTitle")}
                description={t("workingTime.exports.noBatches")}
              />
            ) : (
              <ExportBatches
                key={data.batches[0]?.id}
                batches={data.batches}
                downloading={downloading}
                downloadFailed={downloadFailed}
                onDownload={(batch) => void download(batch)}
              />
            )}
          </section>
        </>
      )}
      {confirmation && (
        <TimeExportConfirmation
          count={confirmation.items.length}
          offset={Boolean(confirmedOffset)}
          month={confirmation.month}
          adjustments={
            confirmation.items.filter((item) => item.kind === "adjustment" && !item.attributionOnly)
              .length
          }
          relatedMonths={[
            ...new Set(
              confirmation.items.flatMap(
                (item) => item.reconciliation?.map(({ month }) => month) ?? []
              )
            ),
          ].sort()}
          pending={command.isPending}
          stale={Boolean(confirmationStale)}
          failed={
            confirmationStale
              ? t("workingTime.exports.error.notReady")
              : command.error
                ? t(periodErrorKey(command.error))
                : null
          }
          onClose={() => setConfirmation(null)}
          onConfirm={() =>
            !confirmationStale &&
            command.mutate(
              {
                month: confirmation.month,
                snapshotIds: confirmedOffset
                  ? [confirmedOffset.snapshotId]
                  : confirmation.items.map((item) => item.snapshotId),
                ...(confirmedOffset ? { offsetBatchId: confirmedOffset.previousBatchId } : {}),
                ...(confirmedCompanions.length
                  ? { reconciliationSnapshotIds: confirmedCompanions }
                  : {}),
              },
              {
                onSuccess: (batch) => {
                  setConfirmation(null);
                  setCreated(batch);
                },
              }
            )
          }
        />
      )}
    </div>
  );
}
