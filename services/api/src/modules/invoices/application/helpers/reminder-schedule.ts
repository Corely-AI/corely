import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

export type ReminderScheduleInput = {
  tenantTimeZone: string;
  baseInstant: Date;
  intervalDays: number;
  notBeforeLocalDate?: string;
  sendOnlyOnWeekdays: boolean;
};

export const reminderLocalDate = (instant: Date, tz: string): string =>
  formatInTimeZone(instant, tz, "yyyy-MM-dd");

const addDaysToLocalDate = (localDate: string, days: number): string => {
  const date = new Date(`${localDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

const adjustToWeekday = (localDate: string, tz: string): string => {
  let nextDate = localDate;
  for (let i = 0; i < 7; i += 1) {
    const dateUtc = fromZonedTime(`${nextDate}T00:00:00`, tz);
    const day = Number(formatInTimeZone(dateUtc, tz, "i")); // 1=Mon..7=Sun
    if (day !== 6 && day !== 7) {
      return nextDate;
    }
    nextDate = addDaysToLocalDate(nextDate, 1);
  }
  return nextDate;
};

export const computeNextReminderAt = async (input: ReminderScheduleInput): Promise<Date> => {
  const sentLocalDate = reminderLocalDate(input.baseInstant, input.tenantTimeZone);
  const baseLocalDate =
    input.notBeforeLocalDate && input.notBeforeLocalDate > sentLocalDate
      ? input.notBeforeLocalDate
      : sentLocalDate;
  let nextLocalDate = addDaysToLocalDate(baseLocalDate, Math.max(0, input.intervalDays));
  if (input.sendOnlyOnWeekdays) {
    nextLocalDate = adjustToWeekday(nextLocalDate, input.tenantTimeZone);
  }
  return fromZonedTime(`${nextLocalDate}T00:00:00`, input.tenantTimeZone);
};
