import { PageLayout, PageHeader } from "@corely/web-shared/shared/crud";
import { LeadEditor, useLeadAccess } from "../components/lead-links";
import { useCrmIdentityContext } from "../hooks/use-crm-identities";
import { CrmCustomFields } from "../components/crm-custom-fields";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import React from "react";
import { useLocation, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { LeadStatusSchema, type UpdateLeadStatus } from "@corely/contracts";
import { ImportError, ImportSelect } from "../components/crm-import-ui";
import { CrmOutreachLink } from "../components/crm-outreach-link";
import { CrmPartyTimeline } from "../components/crm-party-timeline";
import { User, Building, Mail, Phone } from "lucide-react";
import {
  LoadingSkeleton,
  Card,
  CardHeader,
  CardContent,
  CardTitle,
  CardDescription,
  Badge,
} from "@corely/ui";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { LeadConversionDialog, ConvertedLeadLinks } from "../components/lead-conversion-dialog";
import { SequenceEnrollmentCard } from "../components/SequenceEnrollmentCard";

export default function LeadDetailPage() {
  const leadsPath = "/crm/leads" + useLocation().search;
  const [dirty, setDirty] = React.useState(false);
  const { t } = useTranslation();
  const client = useQueryClient();
  const uiCopy = useUiCopy("ui.crm-leaddetailpage");
  const { read, edit, loading } = useLeadAccess();
  const { key } = useCrmIdentityContext();
  const { id } = useParams<{ id: string }>();
  const { data: lead, isLoading } = useQuery({
    queryKey: key("lead", id, read, edit),
    meta: { persist: false },
    queryFn: () => crmApi.getLead(id ?? ""),
    enabled: !!id && !loading,
  });

  const statusChange = useMutation({
    mutationFn: (input: UpdateLeadStatus) => crmApi.updateLeadStatus(id ?? "", input),
    onSuccess: () => client.invalidateQueries(),
  });

  if (loading || isLoading) {
    return (
      <LoadingSkeleton
        variant="detail"
        label={uiCopy("loading")}
        className="p-6 lg:p-8"
        withHeading
      />
    );
  }
  if (!lead) {
    return <div>{uiCopy("lead-not-found")}</div>;
  }

  return (
    <PageLayout data-testid="crm-lead-detail-page">
      <PageHeader
        title={lead.title || lead.companyName || `${lead.firstName || ""} ${lead.lastName || ""}`}
        back={{ to: leadsPath, label: t("crm.leads.title", { defaultValue: "Leads" }) }}
        actions={
          <div className="flex flex-wrap items-end gap-3">
            {edit && lead.status !== "CONVERTED" && (
              <ImportSelect
                id="lead-status"
                label={t("crm.outreach.leadStatus")}
                value={lead.status}
                disabled={dirty || statusChange.isPending}
                options={LeadStatusSchema.options
                  .filter((status) => status !== "CONVERTED")
                  .map((status) => ({
                    value: status,
                    label: t("crm.outreach.status." + status),
                  }))}
                onChange={(value) => {
                  const expectedStatus = LeadStatusSchema.exclude(["CONVERTED"]).parse(lead.status);
                  statusChange.mutate({
                    expectedStatus,
                    status: LeadStatusSchema.exclude(["CONVERTED"]).parse(value),
                  });
                }}
              />
            )}
            <CrmOutreachLink target={{ type: "lead", id: lead.id }} email={lead.email} />
            <LeadConversionDialog
              disabled={dirty}
              key={lead.id + ":" + lead.linkVersion}
              lead={lead}
            />
          </div>
        }
      />
      <div className="flex items-center gap-2">
        <Badge
          variant={lead.status === "CONVERTED" ? "success" : "secondary"}
          data-testid="crm-lead-status"
        >
          {t("crm.outreach.status." + lead.status)}
        </Badge>
        <span className="text-sm text-muted-foreground">{lead.source}</span>
      </div>

      {statusChange.isError && <ImportError error={statusChange.error} />}
      <LeadEditor onDirty={setDirty} key={JSON.stringify([lead.id, read, edit])} lead={lead} />
      <ConvertedLeadLinks lead={lead} />
      <CrmCustomFields target={{ type: "LEADS", id: lead.id }} />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="md:col-span-2 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>{uiCopy("overview")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {lead.notes && (
                <div>
                  <h4 className="font-medium text-sm text-muted-foreground mb-1">
                    {uiCopy("notes")}
                  </h4>
                  <p className="whitespace-pre-wrap">{lead.notes}</p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4 pt-4">
                <div>
                  <h4 className="font-medium text-sm text-muted-foreground mb-1">
                    {uiCopy("source")}
                  </h4>
                  <p>{lead.source}</p>
                </div>
                <div>
                  <h4 className="font-medium text-sm text-muted-foreground mb-1">
                    {uiCopy("created-at")}
                  </h4>
                  <p>{new Date(lead.createdAt).toLocaleString()}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          {lead.convertedDealId ? (
            <SequenceEnrollmentCard entityType="deal" entityId={lead.convertedDealId} />
          ) : lead.status !== "CONVERTED" ? (
            <Card>
              <CardHeader>
                <CardTitle>{uiCopy("automation")}</CardTitle>
                <CardDescription>{uiCopy("convert-this-lead-to")}</CardDescription>
              </CardHeader>
            </Card>
          ) : null}
          <Card>
            <CardHeader>
              <CardTitle>{uiCopy("contact-info")}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {lead.firstName && (
                <div className="flex items-center gap-2">
                  <User className="h-4 w-4 text-muted-foreground" />
                  <span>
                    {lead.firstName} {lead.lastName}
                  </span>
                </div>
              )}
              {lead.companyName && (
                <div className="flex items-center gap-2">
                  <Building className="h-4 w-4 text-muted-foreground" />
                  <span>{lead.companyName}</span>
                </div>
              )}
              {lead.email && (
                <div className="flex items-center gap-2">
                  <Mail className="h-4 w-4 text-muted-foreground" />
                  <a href={`mailto:${lead.email}`} className="hover:underline">
                    {lead.email}
                  </a>
                </div>
              )}
              {lead.phone && (
                <div className="flex items-center gap-2">
                  <Phone className="h-4 w-4 text-muted-foreground" />
                  <a href={`tel:${lead.phone}`} className="hover:underline">
                    {lead.phone}
                  </a>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
      <CrmPartyTimeline leadId={lead.id} />
    </PageLayout>
  );
}
