import type { PlannedShift, PlannedShiftInput } from "@corely/contracts";

export type ShiftFormValues = Required<Omit<PlannedShiftInput, "note">> & { note: string };
export type ShiftField = keyof ShiftFormValues;

export function shiftFormValues(shift: PlannedShift | null, firstDay: string): ShiftFormValues {
  return {
    date: shift?.date ?? firstDay,
    startTime: shift?.startTime ?? "09:00",
    endTime: shift?.endTime ?? "17:00",
    label: shift?.label ?? "",
    staffId: shift?.staffId ?? null,
    note: shift?.note ?? "",
  };
}

function comparableValue(field: ShiftField, values: ShiftFormValues) {
  return field === "label" || field === "note" ? values[field].trim() : values[field];
}

export function reconcileShiftValues(
  base: PlannedShift,
  local: ShiftFormValues,
  latest: PlannedShift
): { values: ShiftFormValues; conflicts: ShiftField[] } {
  const values = shiftFormValues(latest, latest.date);
  const original = shiftFormValues(base, base.date);
  const conflicts: ShiftField[] = [];

  function reconcile<Field extends ShiftField>(field: Field) {
    const originalValue = comparableValue(field, original);
    const localValue = comparableValue(field, local);
    const latestValue = comparableValue(field, values);
    if (localValue === originalValue) {
      return;
    }
    if (latestValue !== originalValue && latestValue !== localValue) {
      conflicts.push(field);
    }
    values[field] = local[field];
  }

  reconcile("date");
  reconcile("startTime");
  reconcile("endTime");
  reconcile("label");
  reconcile("staffId");
  reconcile("note");

  return { values, conflicts };
}
