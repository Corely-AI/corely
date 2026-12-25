import type { CrmDealReportSource, CrmOperationalReport, CrmReportQuery } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
export type CrmDealSignal = {
  source: CrmDealReportSource;
  status: "OPEN" | "WON" | "LOST";
  pipelineId: string;
  openFollowUps: number;
};
export type CrmReportData = Omit<
  CrmOperationalReport,
  "sourceVersion" | "pipelineName" | "pipelineVersion"
>;
export interface CrmReportQueryPort {
  hasOpenFollowUp(tenantId: string, dealId: string): Promise<boolean>;
  report(tenantId: string, query: CrmReportQuery, asOf: Date): Promise<CrmReportData>;
  source(
    tenantId: string,
    dealId: string,
    asOf: Date,
    tx?: TransactionContext,
    lock?: boolean
  ): Promise<CrmDealSignal | null>;
}
export const CRM_REPORT_QUERY_PORT = "crm/report-query";
