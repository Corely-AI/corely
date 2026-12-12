import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  CrmOperationalTools,
  CrmOperationalReportSchema,
  CrmFollowUpProposalSchema,
  CrmFollowUpResultSchema,
} from "@corely/contracts";
import { Button, Card, CardContent } from "@corely/ui";
import type { ToolRendererProps } from "@corely/web-shared/shared/components/chat/ChatParts";
import { CrmReportMetrics } from "./crm-report-metrics";
import { CrmFollowUpSummary } from "./crm-follow-up-review";
export function CrmOperationalToolRenderer(props: ToolRendererProps) {
  const { t } = useTranslation(),
    [submitting, setSubmitting] = useState(false);
  const proposal = CrmFollowUpProposalSchema.safeParse(
    props.state === "approval-requested" ? props.input : props.output
  );
  const report = CrmOperationalReportSchema.safeParse(props.output),
    result = CrmFollowUpResultSchema.safeParse(props.output);
  const approve = async (approved: boolean) => {
    if (!props.approval?.id || !props.addToolApprovalResponse || submitting) {
      return;
    }
    setSubmitting(true);
    try {
      await props.addToolApprovalResponse({ id: props.approval.id, approved });
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <Card className="my-3">
      <CardContent className="space-y-4 p-4 sm:p-5">
        {props.state === "output-error" || props.state === "output-denied" ? (
          <p role="alert" className="text-sm text-danger">
            {t("crm.reports.toolFailed")}
          </p>
        ) : props.toolName === CrmOperationalTools.report && report.success ? (
          <>
            <p className="text-sm text-muted-foreground">
              {t("crm.reports.toolReport", {
                pipeline: report.data.pipelineName,
                date: report.data.retrievedAt,
              })}
            </p>
            <CrmReportMetrics report={report.data} />
            <Button variant="outline" asChild>
              <Link to="/crm/reports">{t("crm.reports.title")}</Link>
            </Button>
          </>
        ) : result.success ? (
          <div role="status" className="space-y-3">
            <p>{t("crm.reports.applied")}</p>
            <p className="break-words text-sm">{result.data.subject}</p>
            <Button variant="outline" asChild>
              <Link to={result.data.path}>{t("crm.reports.openDeal")}</Link>
            </Button>
          </div>
        ) : proposal.success ? (
          <>
            <h3 className="font-semibold">{t("crm.reports.review")}</h3>
            <CrmFollowUpSummary proposal={proposal.data} />
            {props.state === "approval-requested" && (
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="accent"
                  disabled={
                    submitting ||
                    !props.addToolApprovalResponse ||
                    Date.parse(proposal.data.expiresAt) <= Date.now()
                  }
                  onClick={() => void approve(true)}
                >
                  {t("crm.reports.apply")}
                </Button>
                <Button
                  variant="outline"
                  disabled={submitting || !props.addToolApprovalResponse}
                  onClick={() => void approve(false)}
                >
                  {t("common.cancel")}
                </Button>
              </div>
            )}
          </>
        ) : (
          <p role="status" className="text-sm text-muted-foreground">
            {t(
              props.state === "output-available" || props.state === "approval-requested"
                ? "crm.reports.toolFailed"
                : "common.loading"
            )}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
