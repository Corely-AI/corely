import type { VietnamesePeriodReport } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";

export const VIETNAMESE_PERIOD_REPORT_SOURCE = "accounting/vietnamese-period-report-source";

export interface VietnamesePeriodReportSourcePort {
  readLines(
    tenantId: string,
    throughDate: string,
    tx?: TransactionContext
  ): Promise<VietnamesePeriodReport["journal"]>;
}
