import { useRef, useState, type FormEvent } from "react";
import { createIdempotencyKey } from "@corely/api-client";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { AccountingPeriodDto } from "@corely/contracts";
import {
  Badge,
  Button,
  Card,
  CardContent,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Textarea,
} from "@corely/ui";
import { PageLoadingSkeleton } from "@corely/web-shared/shared/components/page-loading-skeleton";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { formatDateTime } from "@corely/web-shared/shared/lib/formatters";
import { useAccountingPeriods, useClosePeriod, useReopenPeriod } from "../queries";

export function AccountingPeriodsPage() {
  const { t } = useTranslation();
  const periods = useAccountingPeriods();
  const permissions = useEffectivePermissions();
  const [picked, setPicked] = useState<AccountingPeriodDto>();
  const requests = useRef(new Map<string, string>());
  const canManage = hasPermission(permissions.data?.permissions, "accounting.period.manage");
  if (periods.isLoading) {
    return <PageLoadingSkeleton />;
  }
  return (
    <div className="container space-y-5 py-6">
      <Button asChild variant="outline">
        <Link to="/accounting">{t("accounting.dashboard.title")}</Link>
      </Button>
      <h1 className="text-3xl font-bold">{t("accounting.operations.periods")}</h1>
      {periods.error ? (
        <div className="space-y-2">
          <p role="alert" className="text-destructive">
            {periods.error.message}
          </p>
          <Button
            variant="outline"
            disabled={periods.isFetching}
            onClick={() => void periods.refetch()}
          >
            {t("common.retry")}
          </Button>
        </div>
      ) : !periods.data?.length ? (
        <p>{t("accounting.operations.noPeriods")}</p>
      ) : (
        <Card>
          <CardContent className="overflow-x-auto pt-6">
            <table className="w-full text-sm">
              <thead className="bg-muted">
                <tr>
                  <th scope="col" className="p-2 text-left">
                    {t("accounting.operations.periods")}
                  </th>
                  <th scope="col" className="p-2 text-left">
                    {t("accounting.operations.periodDates")}
                  </th>
                  <th scope="col" className="p-2 text-left">
                    {t("common.status")}
                  </th>
                  <th scope="col" className="p-2 text-left">
                    {t("accounting.operations.closedDetails")}
                  </th>
                  {canManage && (
                    <th scope="col" className="p-2">
                      <span className="sr-only">{t("common.actions")}</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {periods.data.map((period) => (
                  <tr key={period.id} className="border-t">
                    <td className="p-2 font-medium">{period.name}</td>
                    <td className="p-2 whitespace-nowrap">
                      {period.startDate} – {period.endDate}
                    </td>
                    <td className="p-2">
                      <Badge variant="outline">
                        {t(
                          period.status === "Closed"
                            ? "accounting.operations.closed"
                            : "accounting.operations.open"
                        )}
                      </Badge>
                    </td>
                    <td className="p-2">
                      {period.closedAt
                        ? `${formatDateTime(period.closedAt)} · ${period.closedBy ?? "—"}`
                        : "—"}
                    </td>
                    {canManage && (
                      <td className="p-2 text-right">
                        <Button variant="outline" size="sm" onClick={() => setPicked(period)}>
                          {t(
                            period.status === "Open"
                              ? "accounting.operations.close"
                              : "accounting.operations.reopen"
                          )}
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
      {picked && canManage && (
        <PeriodChangeDialog
          period={picked}
          requests={requests.current}
          onDismiss={() => setPicked((current) => (current === picked ? undefined : current))}
          refresh={async () =>
            (await periods.refetch()).data?.find((period) => period.id === picked.id)
          }
        />
      )}
    </div>
  );
}

function PeriodChangeDialog({
  period,
  requests,
  onDismiss,
  refresh,
}: {
  period: AccountingPeriodDto;
  requests: Map<string, string>;
  onDismiss: () => void;
  refresh: () => Promise<AccountingPeriodDto | undefined>;
}) {
  const { t } = useTranslation();
  const close = useClosePeriod();
  const reopen = useReopenPeriod();
  const action = period.status === "Open" ? "close" : "reopen";
  const change = action === "close" ? close : reopen;
  const [reason, setReason] = useState("");
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const confirmedReason = reason.trim();
    if (!change.isPending && confirmedReason.length >= 10) {
      const intent = JSON.stringify([
        period.id,
        action,
        period.closedAt ?? period.updatedAt,
        confirmedReason,
      ]);
      const idempotencyKey = requests.get(intent) ?? createIdempotencyKey();
      requests.set(intent, idempotencyKey);
      const request = { periodId: period.id, reason: confirmedReason, idempotencyKey };
      const handlers = {
        onSuccess: () => {
          requests.delete(intent);
          onDismiss();
        },
        onError: (error: Error) => {
          void refresh().then((currentPeriod) => {
            if (currentPeriod && currentPeriod.updatedAt !== period.updatedAt) {
              requests.delete(intent);
              onDismiss();
            }
          });
          if (
            "status" in error &&
            typeof error.status === "number" &&
            [400, 401, 403, 404, 409, 422].includes(error.status)
          ) {
            requests.delete(intent);
            if (error.status === 409) {
              onDismiss();
            }
          }
        },
      };
      if (action === "close") {
        close.mutate(request, handlers);
      } else {
        reopen.mutate({ ...request, expectedClosedAt: period.closedAt ?? undefined }, handlers);
      }
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !change.isPending) {
          onDismiss();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(`accounting.operations.${action}`)}</DialogTitle>
          <DialogDescription>
            {t(`accounting.operations.${action}Description`, { name: period.name })}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="period-reason">{t("common.reason")}</Label>
            <Textarea
              id="period-reason"
              required
              minLength={10}
              maxLength={500}
              disabled={change.isPending}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              aria-describedby="period-reason-hint"
            />
            <p id="period-reason-hint" className="text-sm text-muted-foreground">
              {t("accounting.operations.reasonHint")}
            </p>
          </div>
          {change.error && (
            <p role="alert" className="text-sm text-destructive">
              {change.error.message}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={change.isPending} onClick={onDismiss}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={change.isPending || reason.trim().length < 10}>
              {t(change.isPending ? "common.saving" : `accounting.operations.${action}`)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
