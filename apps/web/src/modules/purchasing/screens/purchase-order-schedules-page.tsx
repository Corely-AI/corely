import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Badge, Button, LoadingSkeleton } from "@corely/ui";
import type { ChangePurchaseOrderScheduleInput, PurchaseOrderSchedule } from "@corely/contracts";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { CrudListPageLayout } from "@/shared/crud";
import { EmptyState } from "@/shared/components/EmptyState";
import { useWorkspace } from "@/shared/workspaces/workspace-provider";
import { purchasingApi } from "@/lib/purchasing-api";

export const orderSchedulesPath = "/purchasing/purchase-order-schedules";
export const orderSchedulesKey = (workspaceId?: string | null) => [
  "purchase-order-schedules",
  workspaceId,
];

export function PurchaseOrderSchedulesPage() {
  const { activeWorkspaceId } = useWorkspace();
  return <ScheduleList key={activeWorkspaceId} workspaceId={activeWorkspaceId ?? ""} />;
}

function ScheduleList({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const permissions = useEffectivePermissions().data?.permissions;
  const canWrite = hasPermission(permissions, "purchasing.write");
  const [confirmation, setConfirmation] = useState<PurchaseOrderSchedule>();
  const schedules = useQuery({
    queryKey: orderSchedulesKey(workspaceId),
    queryFn: () => purchasingApi.listOrderSchedules(workspaceId),
    enabled: Boolean(workspaceId),
  });
  const action = useMutation({
    mutationFn: ({
      id,
      version,
      action,
    }: {
      id: string;
      version: number;
      action: ChangePurchaseOrderScheduleInput["action"];
    }) =>
      purchasingApi.changeOrderSchedule(workspaceId, id, {
        action,
        expectedVersion: version,
        commandId: crypto.randomUUID(),
      }),
    onSuccess: () => {
      setConfirmation(undefined);
    },
    onSettled: () => void client.invalidateQueries({ queryKey: orderSchedulesKey(workspaceId) }),
  });
  const change = (
    schedule: PurchaseOrderSchedule,
    next: ChangePurchaseOrderScheduleInput["action"]
  ) => action.mutate({ id: schedule.id, version: schedule.version, action: next });
  return (
    <CrudListPageLayout
      title={t("purchasing.orderSchedules.title")}
      subtitle={t("purchasing.orderSchedules.subtitle")}
      primaryAction={
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link to="/purchasing/purchase-orders">{t("purchasing.purchaseOrders.title")}</Link>
          </Button>
          {canWrite && (
            <Button asChild>
              <Link to={`${orderSchedulesPath}/new`}>{t("purchasing.orderSchedules.new")}</Link>
            </Button>
          )}
        </div>
      }
      afterHeading={
        action.isError && (
          <p role="alert" className="text-sm text-destructive">
            {action.error.message}
          </p>
        )
      }
    >
      {schedules.isPending ? (
        <LoadingSkeleton variant="list" label={t("common.loading")} />
      ) : schedules.isError ? (
        <div className="flex flex-wrap items-center gap-3 p-4" role="alert">
          <p>{t("common.error")}</p>
          <Button variant="outline" onClick={() => void schedules.refetch()}>
            {t("purchasing.orderSchedules.retry")}
          </Button>
        </div>
      ) : !schedules.data.schedules.length ? (
        <EmptyState
          title={t("purchasing.orderSchedules.empty")}
          description={t("purchasing.orderSchedules.emptyHelp")}
        />
      ) : (
        <ul className="divide-y divide-border">
          {schedules.data.schedules.map((schedule) => (
            <li
              key={schedule.id}
              className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between"
            >
              <div className="min-w-0 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="break-words font-semibold">{schedule.settings.name}</h2>
                  <Badge variant="outline">
                    {t(`purchasing.orderSchedules.status.${schedule.status}`)}
                  </Badge>
                </div>
                <p className="text-sm text-muted-foreground">
                  {t("purchasing.orderSchedules.nextRun", {
                    date: schedule.nextDate ?? "—",
                    zone: schedule.settings.timeZone,
                  })}
                </p>
                {schedule.issue && (
                  <p role="status" className="text-sm text-destructive">
                    {t(`purchasing.orderSchedules.issue.${schedule.issue}`)}
                  </p>
                )}
                {schedule.lastOrderId && (
                  <Link
                    className="text-sm font-medium underline"
                    to={`/purchasing/purchase-orders/${schedule.lastOrderId}`}
                  >
                    {t("purchasing.orderSchedules.lastOrder")}
                  </Link>
                )}
              </div>
              {canWrite && (schedule.status !== "ENDED" || schedule.canStopReminders) && (
                <div className="flex flex-wrap items-center gap-2">
                  {schedule.status !== "ENDED" && (
                    <>
                      <Button asChild variant="outline" size="sm">
                        <Link to={`${orderSchedulesPath}/${schedule.id}/edit`}>
                          {t("common.edit")}
                        </Link>
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={action.isPending}
                        onClick={() =>
                          change(schedule, schedule.status === "ACTIVE" ? "PAUSE" : "RESUME")
                        }
                      >
                        {t(
                          `purchasing.orderSchedules.${schedule.status === "ACTIVE" ? "pause" : "resume"}`
                        )}
                      </Button>
                    </>
                  )}
                  {schedule.nextDate && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={action.isPending}
                      onClick={() => change(schedule, "SKIP")}
                    >
                      {t("purchasing.orderSchedules.skip")}
                    </Button>
                  )}
                  {confirmation?.id === schedule.id ? (
                    <>
                      <Button
                        variant="destructive"
                        size="sm"
                        disabled={action.isPending}
                        onClick={() => change(confirmation, "END")}
                      >
                        {t("purchasing.orderSchedules.confirmEnd")}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setConfirmation(undefined)}>
                        {t("common.cancel")}
                      </Button>
                    </>
                  ) : (
                    <Button variant="ghost" size="sm" onClick={() => setConfirmation(schedule)}>
                      {t("purchasing.orderSchedules.end")}
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </CrudListPageLayout>
  );
}
