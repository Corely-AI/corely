import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ClipboardCheck, Users } from "lucide-react";
import {
  TimeMonthSchema,
  type DecideTimeCorrection,
  type TimeCorrectionView,
  type TimeStaffOverview,
} from "@corely/contracts";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  LoadingSkeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@corely/ui";
import { DecisionDialog } from "./decision-dialog";
import { StaffPeriodBadge } from "./time-period-sections";
import { CorrectionSummary, FreshnessNotice, LoadError, MonthSwitcher } from "./time-shared";
import { useTimeCommand, useWorkingTimeScope } from "./use-working-time";
import { currentMonth, formatDuration, statusOf } from "./working-time-format";

type Decision = { correction: TimeCorrectionView; decision: DecideTimeCorrection["decision"] };
type StaffRow = TimeStaffOverview["items"][number];

function StaffTable({ items, month }: { items: StaffRow[]; month: string }) {
  const { t } = useTranslation();
  const href = (staffId: string) => `/time/review/${encodeURIComponent(staffId)}?month=${month}`;
  const flags = (item: StaffRow) => (
    <span className="flex flex-wrap gap-1">
      <StaffPeriodBadge staffId={item.staffId} month={month} />
      {!item.linked && <Badge variant="muted">{t("workingTime.notLinked")}</Badge>}
      {item.flaggedRecords > 0 && (
        <Badge variant="warning">
          {t("workingTime.flaggedCount", { total: item.flaggedRecords })}
        </Badge>
      )}
      {item.pendingCorrections > 0 && (
        <Badge variant="accent">
          {t("workingTime.pendingCount", { total: item.pendingCorrections })}
        </Badge>
      )}
    </span>
  );
  return (
    <>
      <Card className="hidden md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("workingTime.staff")}</TableHead>
              <TableHead className="text-right">{t("workingTime.worked")}</TableHead>
              <TableHead className="text-right">{t("workingTime.breaks")}</TableHead>
              <TableHead>{t("workingTime.attention")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => (
              <TableRow key={item.staffId}>
                <TableCell>
                  <Link
                    className="font-medium text-primary hover:underline"
                    to={href(item.staffId)}
                  >
                    {item.displayName}
                  </Link>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatDuration(item.workedSeconds)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatDuration(item.breakSeconds)}
                </TableCell>
                <TableCell>{flags(item)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      <ul className="space-y-2 md:hidden">
        {items.map((item) => (
          <li key={item.staffId}>
            <Link to={href(item.staffId)} className="block">
              <Card>
                <CardContent className="space-y-1 p-4">
                  <p className="font-medium">{item.displayName}</p>
                  <p className="text-sm text-muted-foreground tabular-nums">
                    {t("workingTime.workedShort", { value: formatDuration(item.workedSeconds) })} ·{" "}
                    {t("workingTime.breakShort", { value: formatDuration(item.breakSeconds) })}
                  </p>
                  {flags(item)}
                </CardContent>
              </Card>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

/** "Time review": monthly staff overview plus the pending correction inbox for reviewers. */
export function TimeReviewPage() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const [params, setParams] = useSearchParams();
  const requested = TimeMonthSchema.safeParse(params.get("month"));
  const month = requested.success ? requested.data : currentMonth();
  const scope = useWorkingTimeScope();
  const [decision, setDecision] = useState<Decision | null>(null);
  const overview = useQuery({
    queryKey: [...scope.queryKey, "overview", month],
    queryFn: ({ signal }) => scope.requireClient().overview(month, signal),
    enabled: Boolean(scope.client),
    retry: (count, error) => statusOf(error) >= 500 && count < 1,
    meta: { persist: false },
  });
  const canReview = overview.data?.canReview ?? false;
  const inbox = useQuery({
    queryKey: [...scope.queryKey, "inbox"],
    queryFn: ({ signal }) => scope.requireClient().inbox(signal),
    enabled: Boolean(scope.client) && canReview,
    retry: (count, error) => statusOf(error) >= 500 && count < 1,
    meta: { persist: false },
  });
  const command = useTimeCommand(
    (input: { id: string; body: DecideTimeCorrection }, key: string) =>
      scope.requireClient().decide(input.id, input.body, key),
    scope.queryKey
  );
  const data = overview.data;
  const setMonth = (value: string) => {
    const next = new URLSearchParams(params);
    next.set("month", value);
    setParams(next, { replace: true });
  };
  const commandError = command.error
    ? t(
        statusOf(command.error) === 409
          ? "workingTime.decisionConflict"
          : statusOf(command.error) === 403
            ? "workingTime.decisionForbidden"
            : "workingTime.saveFailed"
      )
    : null;

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-h1 text-foreground">{t("workingTime.reviewTitle")}</h1>
          <p className="text-sm text-muted-foreground">{t("workingTime.reviewSubtitle")}</p>
        </div>
        <MonthSwitcher month={month} locale={locale} onChange={setMonth} />
      </div>
      {command.isSuccess && !decision && (
        <Alert>
          <AlertDescription>{t("workingTime.decisionSaved")}</AlertDescription>
        </Alert>
      )}
      {(overview.isPending || (!scope.client && scope.loading)) && (
        <LoadingSkeleton label={t("workingTime.loading")} variant="list" />
      )}
      {overview.isError && !data && (
        <LoadError error={overview.error} onRetry={() => void overview.refetch()} />
      )}
      {data && (
        <>
          <FreshnessNotice freshness={data.freshness} locale={locale} />
          {canReview && (
            <section className="space-y-3" aria-labelledby="time-inbox-heading">
              <h2 id="time-inbox-heading" className="text-lg font-semibold">
                {t("workingTime.inboxTitle")}
              </h2>
              {inbox.isPending && (
                <LoadingSkeleton label={t("workingTime.loading")} variant="list" />
              )}
              {inbox.isError && (
                <LoadError error={inbox.error} onRetry={() => void inbox.refetch()} />
              )}
              {inbox.data && inbox.data.items.length === 0 && (
                <EmptyState
                  icon={ClipboardCheck}
                  title={t("workingTime.inboxEmptyTitle")}
                  description={t("workingTime.inboxEmpty")}
                />
              )}
              {inbox.data && inbox.data.items.length > 0 && (
                <Card>
                  <CardContent className="divide-y divide-border p-0">
                    {inbox.data.items.map((correction) => (
                      <div
                        key={correction.id}
                        className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between"
                      >
                        <div className="min-w-0 space-y-1">
                          <p className="font-medium">{correction.staffName}</p>
                          <CorrectionSummary
                            correction={correction}
                            locale={locale}
                            timeZone={data.timeZone}
                          />
                        </div>
                        <div className="flex shrink-0 gap-2">
                          {(["approve", "reject"] as const).map((value) => (
                            <Button
                              key={value}
                              size="sm"
                              variant={value === "approve" ? "default" : "outline"}
                              onClick={() => {
                                command.reset();
                                setDecision({ correction, decision: value });
                              }}
                            >
                              {t(`workingTime.${value}`)}
                            </Button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}
            </section>
          )}
          <section className="space-y-3" aria-labelledby="time-staff-heading">
            <h2 id="time-staff-heading" className="text-lg font-semibold">
              {t("workingTime.staffTitle")}
            </h2>
            {data.items.length === 0 ? (
              <EmptyState
                icon={Users}
                title={t("workingTime.noStaffTitle")}
                description={t("workingTime.noStaff")}
              />
            ) : (
              <StaffTable items={data.items} month={month} />
            )}
          </section>
        </>
      )}
      {decision && data && (
        <DecisionDialog
          correction={decision.correction}
          decision={decision.decision}
          locale={locale}
          timeZone={data.timeZone}
          pending={command.isPending}
          failed={commandError}
          onClose={() => setDecision(null)}
          onSubmit={(body) =>
            command.mutate(
              { id: decision.correction.id, body },
              { onSuccess: () => setDecision(null) }
            )
          }
        />
      )}
    </div>
  );
}
