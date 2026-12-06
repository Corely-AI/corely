import type { AccountingJurisdiction } from "@corely/contracts";
import { AccountingPeriodAggregate } from "./accounting-period.aggregate";
import { germanPeriodName } from "./german-skr03-chart";

const PROFILE_PERIOD_NAME: Record<
  AccountingJurisdiction,
  (year: number, monthIndex: number) => string
> = {
  VN: (year, monthIndex) => `Tháng ${monthIndex + 1}/${year}`,
  DE: germanPeriodName,
};

/** Twelve calendar-month periods for one fiscal year of a statutory ledger. */
export function createProfileYearPeriods(params: {
  tenantId: string;
  jurisdiction: AccountingJurisdiction;
  year: number;
  newId: () => string;
  now: Date;
}): AccountingPeriodAggregate[] {
  const { tenantId, jurisdiction, year, newId, now } = params;
  const periodName = PROFILE_PERIOD_NAME[jurisdiction];
  return Array.from({ length: 12 }, (_, month) =>
    AccountingPeriodAggregate.create({
      id: newId(),
      tenantId,
      fiscalYearId: `FY${year}`,
      name: periodName(year, month),
      startDate: new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10),
      endDate: new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10),
      now,
    })
  );
}
