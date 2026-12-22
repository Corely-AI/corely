import { useTranslation } from "react-i18next";
import { CrmFieldsDialog } from "./crm-fields-dialog";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { type LeadDto } from "@corely/contracts";
import { Card, CardContent } from "@corely/ui";

interface LeadCardProps {
  lead: LeadDto;
  onClick: () => void;
}

const statusColors: Record<string, string> = {
  NEW: "bg-accent/10 text-foreground",
  QUALIFIED: "bg-warning/10 text-foreground",
  DISQUALIFIED: "bg-destructive/10 text-foreground",
  CONVERTED: "bg-success/10 text-foreground",
};

export function LeadCard({ lead, onClick }: LeadCardProps) {
  const { t } = useTranslation();
  const uiCopy = useUiCopy("ui.crm-leadcard");
  const statusColor = statusColors[lead.status] || "bg-muted text-foreground";

  return (
    <Card
      onClick={onClick}
      className="cursor-pointer hover:shadow-md transition-shadow"
      data-testid={`crm-leads-row-${lead.id}`}
    >
      <CardContent className="p-4 space-y-3">
        <div className="flex justify-between items-start">
          <div>
            <h3 className="font-semibold text-lg text-foreground">
              {lead.title ||
                lead.companyName ||
                `${lead.firstName || ""} ${lead.lastName || ""}` ||
                uiCopy("unnamed-lead")}
            </h3>
            {(lead.title || lead.companyName) && (lead.firstName || lead.lastName) && (
              <p className="text-sm text-muted-foreground">
                {lead.firstName} {lead.lastName}
              </p>
            )}
          </div>
          <span className={`px-2 py-1 rounded-full text-xs font-medium uppercase ${statusColor}`}>
            {t("crm.outreach.status." + lead.status)}
          </span>
        </div>

        <div className="flex gap-4 text-sm text-muted-foreground">
          {lead.email && (
            <div className="flex items-center gap-1">
              <span>{lead.email}</span>
            </div>
          )}
          {lead.phone && (
            <div className="flex items-center gap-1">
              <span>{lead.phone}</span>
            </div>
          )}
        </div>

        <CrmFieldsDialog
          target={{ type: "LEADS", id: lead.id }}
          title={
            lead.title ||
            lead.companyName ||
            [lead.firstName, lead.lastName].filter(Boolean).join(" ")
          }
        />
        <div className="text-xs text-muted-foreground pt-2 border-t">
          {uiCopy("source") + " "}
          {lead.source}
          {" " + uiCopy("created") + " "}
          {new Date(lead.createdAt).toLocaleDateString()}
        </div>
      </CardContent>
    </Card>
  );
}
