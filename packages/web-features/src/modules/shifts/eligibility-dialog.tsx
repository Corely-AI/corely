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
import type { RosterPeriodView, ShiftEligibility, ShiftsStaffOption } from "@corely/contracts";
import type { CoverageCopy } from "./coverage-copy";

type Row = { key: string; label: string; staffIds: string[] };

/** Replace-all editor for per-position eligibility. Archived staff are not offered. */
export function EligibilityDialog({
  period,
  staff,
  t,
  busy,
  error,
  onSave,
  onClose,
}: {
  period: Pick<RosterPeriodView, "eligibility">;
  staff: ShiftsStaffOption[];
  t: CoverageCopy;
  busy: boolean;
  error: string;
  onSave: (eligibility: ShiftEligibility[]) => void;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(() =>
    period.eligibility.map((entry) => ({
      key: entry.label,
      label: entry.label,
      staffIds: entry.staffIds,
    }))
  );
  const [invalid, setInvalid] = useState(false);
  const update = (key: string, patch: Partial<Row>) =>
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  function submit(event: FormEvent) {
    event.preventDefault();
    const labels = rows.map((row) => row.label.trim().toLowerCase());
    if (
      labels.some((label) => !label) ||
      new Set(labels).size !== labels.length ||
      rows.some((row) => row.staffIds.length === 0)
    ) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    onSave(rows.map((row) => ({ label: row.label.trim(), staffIds: row.staffIds })));
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t.eligibilityTitle}</DialogTitle>
          <DialogDescription>{t.eligibilityHint}</DialogDescription>
        </DialogHeader>
        <form id="eligibility-form" className="space-y-3" onSubmit={submit} noValidate>
          <ol className="space-y-3">
            {rows.map((row) => {
              const options = staff.filter(
                (option) => !option.archived || row.staffIds.includes(option.id)
              );
              return (
                <li key={row.key} className="space-y-2 rounded-md border p-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                    <div className="grid flex-1 gap-1">
                      <Label htmlFor={`elig-label-${row.key}`}>{t.position}</Label>
                      <Input
                        id={`elig-label-${row.key}`}
                        maxLength={80}
                        value={row.label}
                        onChange={(event) => update(row.key, { label: event.target.value })}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        setRows((current) =>
                          current.filter((candidate) => candidate.key !== row.key)
                        )
                      }
                    >
                      {t.remove}
                    </Button>
                  </div>
                  <fieldset className="grid gap-1 sm:grid-cols-2">
                    <legend className="sr-only">
                      {t.selectStaff} · {row.label}
                    </legend>
                    {options.map((option) => (
                      <label key={option.id} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          className="h-4 w-4"
                          checked={row.staffIds.includes(option.id)}
                          onChange={(event) =>
                            update(row.key, {
                              staffIds: event.target.checked
                                ? [...row.staffIds, option.id]
                                : row.staffIds.filter((id) => id !== option.id),
                            })
                          }
                        />
                        {option.displayName}
                      </label>
                    ))}
                  </fieldset>
                </li>
              );
            })}
          </ol>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() =>
              setRows((current) => [
                ...current,
                { key: crypto.randomUUID(), label: "", staffIds: [] },
              ])
            }
          >
            {t.addPosition}
          </Button>
          {(invalid || error) && (
            <p role="alert" className="text-sm text-destructive">
              {invalid ? t.invalidEligibility : error}
            </p>
          )}
        </form>
        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            {t.cancel}
          </Button>
          <Button type="submit" form="eligibility-form" disabled={busy}>
            {t.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
