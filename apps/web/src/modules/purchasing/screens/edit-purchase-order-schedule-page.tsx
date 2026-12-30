import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Card, CardContent, Input, Label, LoadingSkeleton } from "@corely/ui";
import {
  PurchaseOrderScheduleSettingsSchema,
  type PurchaseOrderSchedule,
  type PurchaseOrderScheduleSettings,
} from "@corely/contracts";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud/page-layout";
import { useWorkspace } from "@/shared/workspaces/workspace-provider";
import { purchasingApi } from "@/lib/purchasing-api";
import { orderSchedulesKey, orderSchedulesPath } from "./purchase-order-schedules-page";

const emptySettings = (): PurchaseOrderScheduleSettings => ({
  name: "",
  supplierPartyId: "",
  startDate: new Intl.DateTimeFormat("sv-SE").format(new Date()),
  endDate: null,
  frequency: "MONTHLY",
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  dueDays: 0,
  currency: "",
  priceToleranceMinor: 0,
  lines: [{ description: "", quantity: 1, expectedUnitPriceMinor: null }],
  reminder: null,
});

export function EditPurchaseOrderSchedulePage() {
  const { scheduleId } = useParams();
  const { activeWorkspaceId } = useWorkspace();
  const workspaceId = activeWorkspaceId ?? "";
  const { t } = useTranslation();
  const schedules = useQuery({
    queryKey: orderSchedulesKey(workspaceId),
    queryFn: () => purchasingApi.listOrderSchedules(workspaceId),
    enabled: Boolean(workspaceId && scheduleId),
  });
  const schedule = schedules.data?.schedules.find((entry) => entry.id === scheduleId);
  return (
    <PageLayout>
      <PageHeader
        title={t(`purchasing.orderSchedules.${scheduleId ? "edit" : "new"}`)}
        back={{ to: orderSchedulesPath, label: t("purchasing.orderSchedules.title") }}
      />
      {scheduleId && schedules.isPending ? (
        <LoadingSkeleton variant="form" label={t("common.loading")} />
      ) : scheduleId && (!schedule || schedules.isError) ? (
        <div role="alert" className="space-y-2">
          <p>{t("purchasing.orderSchedules.unavailable")}</p>
          <Button variant="outline" onClick={() => void schedules.refetch()}>
            {t("purchasing.orderSchedules.retry")}
          </Button>
        </div>
      ) : (
        workspaceId && (
          <ScheduleForm
            key={`${workspaceId}:${scheduleId ?? "new"}`}
            workspaceId={workspaceId}
            schedule={schedule}
          />
        )
      )}
    </PageLayout>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

function ScheduleForm({
  workspaceId,
  schedule,
}: {
  workspaceId: string;
  schedule?: PurchaseOrderSchedule;
}) {
  const { t } = useTranslation();
  const label = (key: string) => t(`purchasing.orderSchedules.${key}`);
  const client = useQueryClient();
  const navigate = useNavigate();
  const [version] = useState(schedule?.version);
  const [settings, setSettings] = useState(schedule?.settings ?? emptySettings);
  const [supplierSearch, setSupplierSearch] = useState("");
  const [reminderEnabled, setReminderEnabled] = useState(Boolean(settings.reminder));
  const [confirmedAddress, setConfirmedAddress] = useState<string>();
  const [reminderLimit, setReminderLimit] = useState(settings.reminder?.limit ?? 1);
  const [reminderInterval, setReminderInterval] = useState(settings.reminder?.intervalDays ?? 3);
  const [validation, setValidation] = useState<string>();
  const command = useRef<{ key: string; payload: string } | undefined>(undefined);
  const update = <K extends keyof PurchaseOrderScheduleSettings>(
    key: K,
    value: PurchaseOrderScheduleSettings[K]
  ) => setSettings((current) => ({ ...current, [key]: value }));
  const setLine = (index: number, patch: Partial<PurchaseOrderScheduleSettings["lines"][number]>) =>
    update(
      "lines",
      settings.lines.map((line, position) => (position === index ? { ...line, ...patch } : line))
    );

  const suppliers = useQuery({
    queryKey: ["schedule-suppliers", workspaceId, supplierSearch],
    queryFn: () => purchasingApi.listSuppliers({ search: supplierSearch, pageSize: 100 }),
  });
  const recipient = useQuery({
    queryKey: ["schedule-recipient", workspaceId, settings.supplierPartyId],
    queryFn: () =>
      purchasingApi.previewOrderScheduleRecipient(workspaceId, settings.supplierPartyId),
    enabled: Boolean(settings.supplierPartyId),
  });
  const save = useMutation({
    mutationFn: (updated: PurchaseOrderScheduleSettings) => {
      const payload = JSON.stringify(updated);
      if (command.current?.payload !== payload) {
        command.current = { payload, key: crypto.randomUUID() };
      }
      return purchasingApi.saveOrderSchedule(workspaceId, schedule?.id, {
        settings: updated,
        expectedVersion: version,
        commandId: command.current.key,
      });
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: orderSchedulesKey(workspaceId) });
      navigate(orderSchedulesPath);
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (reminderEnabled && (!confirmedAddress || confirmedAddress !== recipient.data?.recipient)) {
      setValidation(label("confirmRecipient"));
      return;
    }
    const result = PurchaseOrderScheduleSettingsSchema.safeParse({
      ...settings,
      reminder: reminderEnabled
        ? {
            limit: reminderLimit,
            intervalDays: reminderInterval,
            confirmedRecipient: confirmedAddress,
          }
        : null,
    });
    if (!result.success) {
      setValidation(label("invalid"));
      return;
    }
    setValidation(undefined);
    save.mutate(result.data);
  }

  return (
    <form className="space-y-4" onSubmit={submit}>
      <Card>
        <CardContent className="grid gap-4 pt-6 sm:grid-cols-2 lg:grid-cols-3">
          <Field id="schedule-name" label={label("name")}>
            <Input
              id="schedule-name"
              required
              maxLength={100}
              value={settings.name}
              onChange={(event) => update("name", event.target.value)}
            />
          </Field>
          <Field id="supplier-search" label={label("supplierSearch")}>
            <Input
              id="supplier-search"
              value={supplierSearch}
              onChange={(event) => setSupplierSearch(event.target.value)}
            />
          </Field>
          <Field id="schedule-supplier" label={label("supplier")}>
            <select
              id="schedule-supplier"
              className="h-10 w-full rounded-md border bg-background px-3"
              required
              value={settings.supplierPartyId}
              onChange={(event) => {
                update("supplierPartyId", event.target.value);
                setConfirmedAddress(undefined);
              }}
            >
              <option value="">{label("selectSupplier")}</option>
              {settings.supplierPartyId &&
                !suppliers.data?.suppliers.some(
                  (supplier) => supplier.id === settings.supplierPartyId
                ) && <option value={settings.supplierPartyId}>{label("currentSupplier")}</option>}
              {suppliers.data?.suppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.displayName}
                </option>
              ))}
            </select>
            {suppliers.isError && <p className="text-sm text-destructive">{t("common.error")}</p>}
          </Field>
          <Field id="schedule-start" label={label("start")}>
            <Input
              id="schedule-start"
              type="date"
              required
              value={settings.startDate}
              onChange={(event) => update("startDate", event.target.value)}
            />
          </Field>
          <Field id="schedule-end" label={label("endDate")}>
            <Input
              id="schedule-end"
              type="date"
              min={settings.startDate}
              value={settings.endDate ?? ""}
              onChange={(event) => update("endDate", event.target.value || null)}
            />
          </Field>
          <Field id="schedule-frequency" label={label("frequency")}>
            <select
              id="schedule-frequency"
              className="h-10 w-full rounded-md border bg-background px-3"
              value={settings.frequency}
              onChange={(event) =>
                update(
                  "frequency",
                  event.target.value as PurchaseOrderScheduleSettings["frequency"]
                )
              }
            >
              {(["WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY"] as const).map((frequency) => (
                <option key={frequency} value={frequency}>
                  {label(frequency)}
                </option>
              ))}
            </select>
          </Field>
          <Field id="schedule-zone" label={label("timeZone")}>
            <Input
              id="schedule-zone"
              required
              value={settings.timeZone}
              onChange={(event) => update("timeZone", event.target.value)}
            />
          </Field>
          <Field id="schedule-due" label={label("dueDays")}>
            <Input
              id="schedule-due"
              type="number"
              min={0}
              max={90}
              required
              value={settings.dueDays}
              onChange={(event) => update("dueDays", Number(event.target.value))}
            />
          </Field>
          <Field id="schedule-currency" label={label("currency")}>
            <Input
              id="schedule-currency"
              required
              maxLength={3}
              pattern="[A-Z]{3}"
              value={settings.currency}
              onChange={(event) => update("currency", event.target.value.toUpperCase())}
            />
          </Field>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-4 pt-6">
          <h2 className="font-semibold">{label("lines")}</h2>
          <p className="text-sm text-muted-foreground">{label("priceHelp")}</p>
          {settings.lines.map((line, index) => (
            <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-3" key={index}>
              <Field id={`line-description-${index}`} label={label("description")}>
                <Input
                  id={`line-description-${index}`}
                  required
                  value={line.description}
                  onChange={(event) => setLine(index, { description: event.target.value })}
                />
              </Field>
              <Field id={`line-quantity-${index}`} label={label("quantity")}>
                <Input
                  id={`line-quantity-${index}`}
                  type="number"
                  min={1}
                  step={1}
                  required
                  value={line.quantity}
                  onChange={(event) => setLine(index, { quantity: Number(event.target.value) })}
                />
              </Field>
              <Field id={`line-price-${index}`} label={label("price")}>
                <Input
                  id={`line-price-${index}`}
                  type="number"
                  min={0}
                  step={1}
                  value={line.expectedUnitPriceMinor ?? ""}
                  onChange={(event) =>
                    setLine(index, {
                      expectedUnitPriceMinor:
                        event.target.value === "" ? null : Number(event.target.value),
                    })
                  }
                />
              </Field>
              {settings.lines.length > 1 && (
                <Button
                  type="button"
                  className="justify-self-start"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    update(
                      "lines",
                      settings.lines.filter((_, position) => position !== index)
                    )
                  }
                >
                  {label("removeLine")}
                </Button>
              )}
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            disabled={settings.lines.length >= 100}
            onClick={() =>
              update("lines", [
                ...settings.lines,
                { description: "", quantity: 1, expectedUnitPriceMinor: null },
              ])
            }
          >
            {label("addLine")}
          </Button>
          <Field id="schedule-tolerance" label={label("tolerance")}>
            <Input
              id="schedule-tolerance"
              type="number"
              min={0}
              step={1}
              required
              className="max-w-64"
              value={settings.priceToleranceMinor}
              onChange={(event) => update("priceToleranceMinor", Number(event.target.value))}
            />
          </Field>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-4 pt-6">
          <h2 className="font-semibold">{label("delivery")}</h2>
          <p className="text-sm text-muted-foreground">{label("approvalHelp")}</p>
          <p className="break-all text-sm" role="status">
            {recipient.isFetching && settings.supplierPartyId
              ? t("common.loading")
              : recipient.isError
                ? t("common.error")
                : (recipient.data?.recipient ?? label("noEmail"))}
          </p>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={reminderEnabled}
              onChange={(event) => {
                setReminderEnabled(event.target.checked);
                setConfirmedAddress(undefined);
              }}
            />
            {label("enableReminders")}
          </label>
          {reminderEnabled && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id="reminder-limit" label={label("reminderLimit")}>
                <Input
                  id="reminder-limit"
                  type="number"
                  min={1}
                  max={5}
                  required
                  value={reminderLimit}
                  onChange={(event) => setReminderLimit(Number(event.target.value))}
                />
              </Field>
              <Field id="reminder-interval" label={label("reminderInterval")}>
                <Input
                  id="reminder-interval"
                  type="number"
                  min={1}
                  max={14}
                  required
                  value={reminderInterval}
                  onChange={(event) => setReminderInterval(Number(event.target.value))}
                />
              </Field>
              <label className="flex items-start gap-2 sm:col-span-2">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={Boolean(
                    confirmedAddress && confirmedAddress === recipient.data?.recipient
                  )}
                  disabled={!recipient.data?.recipient}
                  onChange={(event) =>
                    setConfirmedAddress(
                      event.target.checked ? (recipient.data?.recipient ?? undefined) : undefined
                    )
                  }
                />
                {label("confirmRecipient")}
              </label>
            </div>
          )}
        </CardContent>
      </Card>
      {(validation || save.isError) && (
        <p role="alert" className="text-sm text-destructive">
          {validation ?? save.error?.message}
        </p>
      )}
      <Button type="submit" disabled={save.isPending || schedule?.status === "ENDED"}>
        {t("common.save")}
      </Button>
    </form>
  );
}
