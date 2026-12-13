import { useState, type FormEvent } from "react";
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
} from "@corely/ui";
import {
  SHIFTS_COVERAGE_LIMITS,
  type CoverageRequirementInput,
  type RosterPeriodView,
} from "@corely/contracts";
import { civilDates, formatCivilDate } from "./shifts-copy";
import type { CoverageCopy } from "./coverage-copy";

type Row = {
  key: string;
  id?: string;
  date: string;
  startTime: string;
  endTime: string;
  label: string;
  required: string;
};
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Replace-all editor for a period's coverage requirements. Values survive failed saves. */
export function CoverageRequirementsDialog({
  period,
  t,
  locale,
  busy,
  error,
  onSave,
  onClose,
}: {
  period: Pick<RosterPeriodView, "startDate" | "endDate" | "timezone" | "coverageRequirements">;
  t: CoverageCopy;
  locale: string;
  busy: boolean;
  error: string;
  onSave: (requirements: CoverageRequirementInput[]) => void;
  onClose: () => void;
}) {
  const days = civilDates(period.startDate, period.endDate);
  const blank = (): Row => ({
    key: crypto.randomUUID(),
    date: days[0],
    startTime: "09:00",
    endTime: "17:00",
    label: "",
    required: "1",
  });
  const [rows, setRows] = useState<Row[]>(() =>
    period.coverageRequirements.map((requirement) => ({
      key: requirement.id,
      id: requirement.id,
      date: requirement.date,
      startTime: requirement.startTime,
      endTime: requirement.endTime,
      label: requirement.label,
      required: String(requirement.required),
    }))
  );
  const [invalid, setInvalid] = useState(false);
  const update = (key: string, patch: Partial<Row>) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  function submit(event: FormEvent) {
    event.preventDefault();
    const valid = rows.every((row) => {
      const required = Number(row.required);
      return (
        days.includes(row.date) &&
        timePattern.test(row.startTime) &&
        timePattern.test(row.endTime) &&
        row.startTime !== row.endTime &&
        row.label.trim().length > 0 &&
        Number.isInteger(required) &&
        required >= 1 &&
        required <= SHIFTS_COVERAGE_LIMITS.requiredMax
      );
    });
    if (!valid) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    onSave(
      rows.map((row) => ({
        ...(row.id ? { id: row.id } : {}),
        date: row.date,
        startTime: row.startTime,
        endTime: row.endTime,
        label: row.label.trim(),
        required: Number(row.required),
      }))
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t.requirementsTitle}</DialogTitle>
          <DialogDescription>
            {t.requirementsHint} ({period.timezone})
          </DialogDescription>
        </DialogHeader>
        <form id="requirements-form" className="space-y-3" onSubmit={submit} noValidate>
          <ol className="space-y-3">
            {rows.map((row, index) => (
              <li
                key={row.key}
                aria-label={`${t.requirementsTitle} ${index + 1}`}
                className="grid gap-2 rounded-md border p-3 sm:grid-cols-6 sm:items-end"
              >
                <div className="grid gap-1 sm:col-span-2">
                  <Label htmlFor={`req-date-${row.key}`}>{t.day}</Label>
                  <select
                    id={`req-date-${row.key}`}
                    className="h-10 rounded-md border bg-background px-3"
                    value={row.date}
                    onChange={(event) => update(row.key, { date: event.target.value })}
                  >
                    {days.map((day) => (
                      <option key={day} value={day}>
                        {formatCivilDate(day, locale)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid gap-1">
                  <Label htmlFor={`req-start-${row.key}`}>{t.start}</Label>
                  <Input
                    id={`req-start-${row.key}`}
                    type="time"
                    value={row.startTime}
                    onChange={(event) => update(row.key, { startTime: event.target.value })}
                  />
                </div>
                <div className="grid gap-1">
                  <Label htmlFor={`req-end-${row.key}`}>
                    {t.end}
                    {timePattern.test(row.endTime) && row.endTime < row.startTime && (
                      <span className="ml-1 text-xs text-muted-foreground">({t.nextDay})</span>
                    )}
                  </Label>
                  <Input
                    id={`req-end-${row.key}`}
                    type="time"
                    value={row.endTime}
                    onChange={(event) => update(row.key, { endTime: event.target.value })}
                  />
                </div>
                <div className="grid gap-1 sm:col-span-2">
                  <Label htmlFor={`req-label-${row.key}`}>{t.position}</Label>
                  <Input
                    id={`req-label-${row.key}`}
                    maxLength={80}
                    value={row.label}
                    onChange={(event) => update(row.key, { label: event.target.value })}
                  />
                </div>
                <div className="grid gap-1 sm:col-span-2">
                  <Label htmlFor={`req-count-${row.key}`}>{t.requiredCount}</Label>
                  <Input
                    id={`req-count-${row.key}`}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={SHIFTS_COVERAGE_LIMITS.requiredMax}
                    value={row.required}
                    onChange={(event) => update(row.key, { required: event.target.value })}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    setRows((current) => current.filter((candidate) => candidate.key !== row.key))
                  }
                >
                  {t.remove}
                </Button>
              </li>
            ))}
          </ol>
          <Button
            type="button"
            variant="outline"
            disabled={busy || rows.length >= SHIFTS_COVERAGE_LIMITS.requirementsPerPeriod}
            onClick={() => setRows((current) => [...current, blank()])}
          >
            {t.addRequirement}
          </Button>
          {(invalid || error) && (
            <p role="alert" className="text-sm text-destructive">
              {invalid ? t.invalidRequirement : error}
            </p>
          )}
        </form>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            {t.cancel}
          </Button>
          <Button type="submit" form="requirements-form" disabled={busy}>
            {t.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
