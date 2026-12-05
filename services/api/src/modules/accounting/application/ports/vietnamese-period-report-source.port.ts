import type { PeriodReportLine } from "../../domain/vietnamese-period-report";
import type { TransactionContext } from "@corely/kernel";

export const VIETNAMESE_PERIOD_REPORT_SOURCE = "accounting/vietnamese-period-report-source";

export interface VietnamesePeriodReportSourcePort {
  readLines(
    tenantId: string,
    legalEntityId: string,
    throughDate: string,
    tx?: TransactionContext
  ): Promise<PeriodReportLine[]>;
}
