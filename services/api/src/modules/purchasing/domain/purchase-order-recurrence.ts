import type { PurchaseOrderScheduleSettings } from "@corely/contracts";
import { addCivilDays, isLocalDate, resolveCivilMinute } from "@corely/kernel";

function occurrence(settings: PurchaseOrderScheduleSettings, index: number): string {
  if (settings.frequency === "WEEKLY") {
    return addCivilDays(settings.startDate, 7 * index);
  }
  const [year, month, day] = settings.startDate.split("-").map(Number);
  const months = { MONTHLY: 1, QUARTERLY: 3, YEARLY: 12 }[settings.frequency];
  const target = new Date(0);
  target.setUTCFullYear(year, month - 1 + months * index, 1);
  const last = new Date(target);
  last.setUTCMonth(target.getUTCMonth() + 1, 0);
  const lastDay = last.getUTCDate();
  target.setUTCDate(Math.min(lastDay, day));
  return target.toISOString().slice(0, 10);
}

export function nextOrderPeriod(
  settings: PurchaseOrderScheduleSettings,
  fromDate: string
): string | null {
  const endDate = settings.endDate ?? "9999-12-31";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || fromDate > endDate) {
    return null;
  }
  const relativeDays = Math.floor(
    (Date.parse(fromDate) - Date.parse(settings.startDate)) / 86_400_000
  );
  const approximateLength = { WEEKLY: 7, MONTHLY: 31, QUARTERLY: 93, YEARLY: 366 }[
    settings.frequency
  ];
  let index = Math.max(0, Math.floor(relativeDays / approximateLength));
  let date = occurrence(settings, index);
  while (date[0] !== "+" && date < fromDate) {
    date = occurrence(settings, ++index);
  }
  return date[0] !== "+" && date <= endDate && orderPeriodDueDate(date, settings.dueDays)
    ? date
    : null;
}

export function orderPeriodDueDate(date: string, dueDays: number) {
  const dueDate = addCivilDays(date, dueDays);
  return isLocalDate(dueDate) ? dueDate : null;
}

export function orderScheduleRunAt(date: string, timeZone: string): Date {
  // Use daylight hours to avoid ordinary DST transitions. For a civil date
  // skipped entirely by a time-zone reform, process the period the next day.
  return (
    resolveCivilMinute(date, "12:00", timeZone) ??
    resolveCivilMinute(addCivilDays(date, 1), "12:00", timeZone) ??
    new Date(`${date}T23:59:59Z`)
  );
}
