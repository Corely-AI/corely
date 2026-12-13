import { useState, type FormEvent, type ReactNode } from "react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Textarea,
} from "@corely/ui";
import type {
  PlannedShift,
  PlannedShiftInput,
  RosterPeriod,
  ShiftsStaffOption,
} from "@corely/contracts";
import { civilDates, formatCivilDate, type ShiftsCopy, type ShiftsErrorKind } from "./shifts-copy";

import { shiftFormValues, type ShiftField, type ShiftFormValues } from "./shift-edit-values";

const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Add/edit dialog. Values survive failed saves; the parent closes it only on success. */
export function ShiftDialog({
  period,
  shift,
  staff,
  t,
  locale,
  busy,
  error,
  onSave,
  onChange,
  conflicts,
  onResolveConflict,
  values,
  onClose,
  onReload,
  canSave,
  latestVersion,
  notice,
}: {
  period: Pick<RosterPeriod, "startDate" | "endDate" | "timezone">;
  shift: PlannedShift | null;
  staff: ShiftsStaffOption[];
  t: ShiftsCopy;
  locale: string;
  busy: boolean;
  error: ShiftsErrorKind | "";
  onSave: (values: PlannedShiftInput) => void;
  onChange: (values: ShiftFormValues) => void;
  conflicts: ShiftField[];
  onResolveConflict: (field: ShiftField, useLatest: boolean) => void;
  values: ShiftFormValues;
  onClose: () => void;
  onReload: () => void;
  canSave: boolean;
  latestVersion: number;
  /** Assignment conflicts returned for a staffed shift. */
  notice?: ReactNode;
}) {
  const days = civilDates(period.startDate, period.endDate);
  const latest = shiftFormValues(shift, days[0]);
  const fieldLabels: Record<ShiftField, string> = {
    date: t.date,
    startTime: t.start,
    endTime: t.end,
    label: t.label,
    staffId: t.staff,
    note: t.note,
  };
  const submitDisabled = busy || !canSave || error === "conflict" || conflicts.length > 0;

  function displayValue(field: ShiftField, source: ShiftFormValues): string {
    if (field === "staffId") {
      return (
        staff.find((option) => option.id === source.staffId)?.displayName ??
        source.staffId ??
        t.openShift
      );
    }
    if (field === "date") {
      return formatCivilDate(source.date, locale);
    }
    return source[field] || "—";
  }
  const [invalid, setInvalid] = useState(false);
  const options = staff.filter((option) => !option.archived || option.id === values.staffId);
  const overnight =
    timePattern.test(values.startTime) &&
    timePattern.test(values.endTime) &&
    values.endTime <= values.startTime;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (submitDisabled) {
      return;
    }
    if (
      !days.includes(values.date) ||
      !timePattern.test(values.startTime) ||
      !timePattern.test(values.endTime) ||
      !values.label.trim()
    ) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    onSave({ ...values, label: values.label.trim(), note: values.note.trim() || null });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{shift ? t.editShift : t.addShift}</DialogTitle>
          <DialogDescription>
            {t.timezone}: {period.timezone} · {t.version} {latestVersion}
          </DialogDescription>
        </DialogHeader>
        <form id="shift-form" onSubmit={submit} noValidate>
          <fieldset disabled={busy || !canSave} className="grid gap-4 sm:grid-cols-2">
            {conflicts.length > 0 && (
              <section aria-labelledby="shift-edit-conflicts" className="space-y-2 sm:col-span-2">
                <h3 id="shift-edit-conflicts" role="alert" className="text-sm font-medium">
                  {t.editConflicts}
                </h3>
                {conflicts.map((field) => (
                  <div
                    key={field}
                    role="group"
                    aria-label={fieldLabels[field]}
                    className="min-w-0 space-y-2 rounded-md border p-3 text-sm"
                  >
                    <p className="font-medium">{fieldLabels[field]}</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Button
                        type="button"
                        variant="outline"
                        className="h-auto min-w-0 flex-col whitespace-normal [overflow-wrap:anywhere]"
                        onClick={() => onResolveConflict(field, false)}
                      >
                        {t.keepMyValue}
                        <span className="font-normal">{displayValue(field, values)}</span>
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        className="h-auto min-w-0 flex-col whitespace-normal [overflow-wrap:anywhere]"
                        onClick={() => onResolveConflict(field, true)}
                      >
                        {t.useSavedValue}
                        <span className="font-normal">{displayValue(field, latest)}</span>
                      </Button>
                    </div>
                  </div>
                ))}
              </section>
            )}
            <div className="grid gap-1 sm:col-span-2">
              <Label htmlFor="shift-date">{t.date}</Label>
              <select
                id="shift-date"
                className="h-10 rounded-md border bg-background px-3"
                value={values.date}
                onChange={(event) => onChange({ ...values, date: event.target.value })}
              >
                {days.map((day) => (
                  <option key={day} value={day}>
                    {formatCivilDate(day, locale)}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="shift-start">{t.start}</Label>
              <Input
                id="shift-start"
                type="time"
                value={values.startTime}
                onChange={(event) => onChange({ ...values, startTime: event.target.value })}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="shift-end">{t.end}</Label>
              <Input
                id="shift-end"
                type="time"
                aria-describedby={overnight ? "shift-overnight" : undefined}
                value={values.endTime}
                onChange={(event) => onChange({ ...values, endTime: event.target.value })}
              />
              {overnight && (
                <span id="shift-overnight" className="text-xs text-muted-foreground">
                  {t.endsNextDay}
                </span>
              )}
            </div>
            <div className="grid gap-1 sm:col-span-2">
              <Label htmlFor="shift-label">{t.label}</Label>
              <Input
                id="shift-label"
                maxLength={80}
                value={values.label}
                onChange={(event) => onChange({ ...values, label: event.target.value })}
              />
            </div>
            <div className="grid gap-1 sm:col-span-2">
              <Label htmlFor="shift-staff">{t.staff}</Label>
              <select
                id="shift-staff"
                className="h-10 rounded-md border bg-background px-3"
                value={values.staffId ?? ""}
                onChange={(event) => onChange({ ...values, staffId: event.target.value || null })}
              >
                <option value="">{t.openShift}</option>
                {options.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.displayName}
                    {option.archived ? ` (${t.staffArchived})` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-1 sm:col-span-2">
              <Label htmlFor="shift-note">{t.note}</Label>
              <Textarea
                id="shift-note"
                maxLength={280}
                value={values.note}
                onChange={(event) => onChange({ ...values, note: event.target.value })}
              />
            </div>
            {notice}
            {!canSave && !error && (
              <p role="status" className="text-sm sm:col-span-2">
                {t.readOnly}
              </p>
            )}
            {(invalid || error) && (
              <p role="alert" className="text-sm text-destructive sm:col-span-2">
                {error ? t[error === "error" ? "failed" : error] : t.invalidShift}
              </p>
            )}
          </fieldset>
        </form>
        <DialogFooter className="gap-2">
          {error === "conflict" && (
            <Button type="button" variant="outline" disabled={busy} onClick={onReload}>
              {t.reload}
            </Button>
          )}
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            {t.cancel}
          </Button>
          <Button type="submit" form="shift-form" disabled={submitDisabled}>
            {t.saveShift}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
