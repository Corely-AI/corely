import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { ApproveTimePeriod, ReturnTimePeriod, TimePeriodView } from "@corely/contracts";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Card,
  CardContent,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  LoadingSkeleton,
  Textarea,
} from "@corely/ui";
import { LoadError } from "./time-shared";
import { useTimeCommand } from "./use-working-time";
import { useTimePeriodScope } from "./time-period-api";
import {
  BlockerText,
  PeriodEventText,
  PeriodStatusBadge,
  WarningText,
  periodErrorKey,
} from "./time-period-shared";
import { formatDateTime, formatDuration, statusOf } from "./working-time-format";

function ReturnDialog({
  name,
  pending,
  failed,
  onClose,
  onSubmit,
}: {
  name: string;
  pending: boolean;
  failed: string | null;
  onClose: () => void;
  onSubmit: (note: string) => void;
}) {
  const { t } = useTranslation();
  const [note, setNote] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (note.trim()) {
      onSubmit(note.trim());
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{t("workingTime.period.returnTitle", { name })}</DialogTitle>
            <DialogDescription>{t("workingTime.period.returnHint")}</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="time-return-note">{t("workingTime.period.returnNote")}</Label>
            <Textarea
              id="time-return-note"
              required
              maxLength={1000}
              value={note}
              disabled={pending}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          {failed && (
            <Alert variant="destructive">
              <AlertDescription>{failed}</AlertDescription>
            </Alert>
          )}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
              {t("workingTime.cancel")}
            </Button>
            <Button type="submit" variant="destructive" disabled={pending || !note.trim()}>
              {t("workingTime.period.return")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Reviewer panel on the staff month: state, blockers, warnings to acknowledge, approval and
 * return. The server revalidates everything against the current content and period version.
 */
export function PeriodReviewCard({
  staffId,
  staffName,
  month,
  locale,
}: {
  staffId: string;
  staffName: string;
  month: string;
  locale: string;
}) {
  const { t } = useTranslation();
  const scope = useTimePeriodScope();
  const [acknowledged, setAcknowledged] = useState<string[]>([]);
  const [returning, setReturning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const query = useQuery({
    queryKey: [...scope.queryKey, "period", staffId, month],
    queryFn: ({ signal }) => scope.requirePeriods().staffPeriod(staffId, month, signal),
    enabled: Boolean(scope.periods && staffId),
    retry: (count, error) => statusOf(error) >= 500 && count < 1,
    meta: { persist: false },
  });
  const approve = useTimeCommand(
    (body: ApproveTimePeriod, key: string) =>
      scope.requirePeriods().approve(staffId, month, body, key),
    scope.queryKey
  );
  const returnCommand = useTimeCommand(
    (body: ReturnTimePeriod, key: string) =>
      scope.requirePeriods().returnPeriod(staffId, month, body, key),
    scope.queryKey
  );
  const period: TimePeriodView | undefined = query.data;
  if (query.isPending) {
    return <LoadingSkeleton label={t("workingTime.loading")} variant="list" />;
  }
  if (!period) {
    return <LoadError error={query.error} onRetry={() => void query.refetch()} />;
  }
  const warningIds = period.warnings.map((item) => item.recordId);
  const allAcknowledged = warningIds.every((id) => acknowledged.includes(id));
  const approvable = period.status !== "approved" && period.blockers.length === 0;
  const returnable = period.status === "open" || period.status === "changedAfterApproval";
  const failed = approve.error ? t(periodErrorKey(approve.error)) : null;
  const toggle = (id: string, checked: boolean) =>
    setAcknowledged((current) =>
      checked ? [...new Set([...current, id])] : current.filter((value) => value !== id)
    );

  return (
    <Card>
      <CardContent className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold" id="time-period-heading">
            {t("workingTime.period.title")}
          </h2>
          <PeriodStatusBadge status={period.status} />
        </div>
        {notice && (
          <Alert>
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        )}
        {period.latestApproval && (
          <p className="text-sm text-muted-foreground">
            {t("workingTime.period.approvalVersion", {
              version: period.latestApproval.approvalVersion,
              when: formatDateTime(period.latestApproval.approvedAt, locale),
              worked: formatDuration(period.latestApproval.workedSeconds),
            })}{" "}
            {t(
              period.latestApproval.exportedBatchId
                ? "workingTime.period.exported"
                : "workingTime.period.notExported"
            )}
          </p>
        )}
        {period.status === "changedAfterApproval" && (
          <Alert variant="destructive">
            <AlertTitle>{t("workingTime.period.changedTitle")}</AlertTitle>
            <AlertDescription>{t("workingTime.period.changedHint")}</AlertDescription>
          </Alert>
        )}
        {period.status === "returned" && period.returnNote && (
          <Alert className="border-warning/50">
            <AlertTitle>{t("workingTime.period.returnedTitle")}</AlertTitle>
            <AlertDescription>{period.returnNote}</AlertDescription>
          </Alert>
        )}
        {period.blockers.length > 0 && (
          <Alert variant="destructive">
            <AlertTitle>{t("workingTime.period.blockedTitle")}</AlertTitle>
            <AlertDescription>
              <ul className="list-disc space-y-1 pl-5">
                {period.blockers.map((item) => (
                  <li key={`${item.code}-${item.recordId ?? item.correctionId}`}>
                    <BlockerText item={item} locale={locale} />
                  </li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        {period.warnings.length > 0 && period.status !== "approved" && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t("workingTime.period.warningsTitle")}</legend>
            {period.warnings.map((item) => (
              <div key={`${item.code}-${item.recordId}`} className="flex items-start gap-2">
                <Checkbox
                  id={`time-ack-${item.recordId}`}
                  checked={acknowledged.includes(item.recordId)}
                  disabled={!period.canReview}
                  onCheckedChange={(value) => toggle(item.recordId, value === true)}
                />
                <Label htmlFor={`time-ack-${item.recordId}`} className="text-sm font-normal">
                  <WarningText item={item} locale={locale} />
                </Label>
              </div>
            ))}
          </fieldset>
        )}
        {failed && (
          <Alert variant="destructive">
            <AlertDescription>{failed}</AlertDescription>
          </Alert>
        )}
        {period.ownPeriod && (
          <p className="text-sm text-muted-foreground">{t("workingTime.period.ownPeriod")}</p>
        )}
        {period.canReview && (
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={!approvable || !allAcknowledged || approve.isPending}
              onClick={() => {
                setNotice(null);
                approve.mutate(
                  {
                    version: period.version,
                    contentHash: period.contentHash,
                    acknowledgedWarnings: acknowledged.filter((id) => warningIds.includes(id)),
                  },
                  {
                    onSuccess: () => {
                      setAcknowledged([]);
                      setNotice(t("workingTime.period.approvedNotice"));
                    },
                  }
                );
              }}
            >
              {t(
                period.status === "changedAfterApproval"
                  ? "workingTime.period.reapprove"
                  : "workingTime.period.approve"
              )}
            </Button>
            <Button
              variant="outline"
              disabled={!returnable}
              onClick={() => {
                returnCommand.reset();
                setReturning(true);
              }}
            >
              {t("workingTime.period.return")}
            </Button>
          </div>
        )}
        {period.history.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">
              {t("workingTime.period.historyTitle", { total: period.history.length })}
            </summary>
            <ol className="mt-2 space-y-1">
              {[...period.history].reverse().map((item) => (
                <li key={`${item.periodVersion}-${item.type}`}>
                  <PeriodEventText item={item} locale={locale} />
                </li>
              ))}
            </ol>
          </details>
        )}
      </CardContent>
      {returning && (
        <ReturnDialog
          name={staffName}
          pending={returnCommand.isPending}
          failed={returnCommand.error ? t(periodErrorKey(returnCommand.error)) : null}
          onClose={() => setReturning(false)}
          onSubmit={(note) =>
            returnCommand.mutate(
              { version: period.version, note },
              {
                onSuccess: () => {
                  setReturning(false);
                  setNotice(t("workingTime.period.returnedNotice"));
                },
              }
            )
          }
        />
      )}
    </Card>
  );
}
