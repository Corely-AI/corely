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

export type ShiftFormValues = Required<Omit<PlannedShiftInput, "note">> & { note: string };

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
  onChange?: () => void;
  onClose: () => void;
  onReload: () => void;
  canSave: boolean;
  latestVersion: number;
  /** Assignment conflicts returned for a staffed shift. */
  notice?: ReactNode;
}) {
  const days = civilDates(period.startDate, period.endDate);
  const [values, setValues] = useState<ShiftFormValues>({
    date: shift?.date ?? days[0],
    startTime: shift?.startTime ?? "09:00",
    endTime: shift?.endTime ?? "17:00",
    label: shift?.label ?? "",
    staffId: shift?.staffId ?? null,
    note: shift?.note ?? "",
  });
  const [invalid, setInvalid] = useState(false);
  const options = staff.filter((option) => !option.archived || option.id === values.staffId);
  const overnight =
    timePattern.test(values.startTime) &&
    timePattern.test(values.endTime) &&
    values.endTime <= values.startTime;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !canSave || error === "conflict") {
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
        <form id="shift-form" onSubmit={submit} onChange={onChange} noValidate>
          <fieldset disabled={busy || !canSave} className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1 sm:col-span-2">
              <Label htmlFor="shift-date">{t.date}</Label>
              <select
                id="shift-date"
                className="h-10 rounded-md border bg-background px-3"
                value={values.date}
                onChange={(event) => setValues({ ...values, date: event.target.value })}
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
                onChange={(event) => setValues({ ...values, startTime: event.target.value })}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="shift-end">{t.end}</Label>
              <Input
                id="shift-end"
                type="time"
                aria-describedby={overnight ? "shift-overnight" : undefined}
                value={values.endTime}
                onChange={(event) => setValues({ ...values, endTime: event.target.value })}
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
                onChange={(event) => setValues({ ...values, label: event.target.value })}
              />
            </div>
            <div className="grid gap-1 sm:col-span-2">
              <Label htmlFor="shift-staff">{t.staff}</Label>
              <select
                id="shift-staff"
                className="h-10 rounded-md border bg-background px-3"
                value={values.staffId ?? ""}
                onChange={(event) => setValues({ ...values, staffId: event.target.value || null })}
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
                onChange={(event) => setValues({ ...values, note: event.target.value })}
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
          <Button
            type="submit"
            form="shift-form"
            disabled={busy || !canSave || error === "conflict"}
          >
            {t.saveShift}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
