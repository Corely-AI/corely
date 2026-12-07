import { Badge, Button } from "@corely/ui";
import type { PlannedShift, RosterPeriodView, ShiftsStaffOption } from "@corely/contracts";
import { civilDates, formatCivilDate, shiftsCopy } from "./shifts-copy";

export function RosterShiftsList({
  period,
  staff,
  locale,
  canManage,
  busy,
  onEdit,
  onRemove,
}: {
  period: RosterPeriodView;
  staff: ShiftsStaffOption[];
  locale: string;
  canManage: boolean;
  busy: boolean;
  onEdit: (shift: PlannedShift) => void;
  onRemove: (id: string) => void;
}) {
  const t = shiftsCopy(locale);
  const staffNames = new Map(staff.map((option) => [option.id, option]));
  const byDay = new Map<string, PlannedShift[]>();
  for (const shift of period.shifts) {
    byDay.set(shift.date, [...(byDay.get(shift.date) ?? []), shift]);
  }
  return (
    <section aria-label={t.shifts} className="space-y-3">
      <h2 className="text-lg font-semibold">{t.shifts}</h2>
      <ol className="space-y-3">
        {civilDates(period.startDate, period.endDate).map((day) => (
          <li key={day} className="rounded-md border p-3">
            <h3 className="font-medium">{formatCivilDate(day, locale)}</h3>
            {(byDay.get(day) ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">{t.noShiftsDay}</p>
            ) : (
              <ul className="mt-2 divide-y">
                {(byDay.get(day) ?? []).map((shift) => {
                  const staff = shift.staffId ? staffNames.get(shift.staffId) : undefined;
                  return (
                    <li
                      key={shift.id}
                      aria-label={`${shift.label} ${shift.startTime}`}
                      className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <p className="font-medium">
                          {shift.startTime}–{shift.endTime}
                          {shift.endTime <= shift.startTime && (
                            <span className="ml-1 text-xs text-muted-foreground">
                              ({t.endsNextDay})
                            </span>
                          )}{" "}
                          · {shift.label}
                        </p>
                        <div className="text-sm">
                          {shift.staffId ? (
                            <>
                              {staff?.displayName ?? shift.staffId}
                              {staff?.archived && (
                                <Badge variant="outline" className="ml-2">
                                  {t.staffArchived}
                                </Badge>
                              )}
                            </>
                          ) : (
                            <Badge variant="secondary">{t.openShift}</Badge>
                          )}
                        </div>
                        {shift.note && (
                          <p className="break-words text-sm text-muted-foreground">{shift.note}</p>
                        )}
                      </div>
                      {canManage && (
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => onEdit(shift)}
                          >
                            {t.editShift}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => onRemove(shift.id)}
                          >
                            {t.removeShift}
                          </Button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
