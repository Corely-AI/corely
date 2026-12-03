import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import React, { useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, User, Building, Mail, Phone, Calendar } from "lucide-react";
import {
  LoadingSkeleton,
  Button,
  Card,
  CardHeader,
  CardContent,
  CardTitle,
  CardDescription,
  Badge,
  Separator,
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@corely/ui";
import { PartyPicker } from "@corely/web-shared/shared/components";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { workspaceQueryKeys } from "@corely/web-shared/shared/workspaces/workspace-query-keys";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { toast } from "sonner";
import { SequenceEnrollmentCard } from "../components/SequenceEnrollmentCard";

export default function LeadDetailPage() {
  const uiCopy = useUiCopy("ui.crm-leaddetailpage");
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const { data: access } = useEffectivePermissions();
  const canConvert =
    hasPermission(access?.permissions, "crm.deals.manage") &&
    hasPermission(access?.permissions, "party.customers.read");
  const canCreateContact = hasPermission(access?.permissions, "party.customers.manage");
  const [partyId, setPartyId] = useState("");
  const [role, setRole] = useState<"CUSTOMER" | "CONTACT">("CUSTOMER");

  const { data: lead, isLoading } = useQuery({
    queryKey: ["lead", id],
    queryFn: () => crmApi.getLead(id!),
    enabled: !!id,
  });

  const convertMutation = useMutation({
    mutationFn: (selection: { existingPartyId?: string; createNewContact?: boolean }) =>
      crmApi.convertLead({ leadId: id!, ...selection }),
    onSuccess: (data) => {
      toast.success(uiCopy("lead-converted-successfully"));
      void queryClient.invalidateQueries({ queryKey: ["leads"] });
      void queryClient.invalidateQueries({ queryKey: ["deals"] });
      void queryClient.invalidateQueries({ queryKey: workspaceQueryKeys.customers.all() });
      void queryClient.invalidateQueries({ queryKey: workspaceQueryKeys.deals.all() });
      // Redirect to the new deal
      if (data.deal) {
        navigate(`/crm/deals/${data.deal.id}`);
      }
    },
    onError: (error) => {
      toast.error(uiCopy("failed-to-convert-lead"));
      console.error(error);
    },
  });

  if (isLoading) {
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
    <div className="p-6 lg:p-8 space-y-6 animate-fade-in" data-testid="crm-lead-detail-page">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-h2 font-bold mb-1">
            {lead.companyName || `${lead.firstName || ""} ${lead.lastName || ""}`}
          </h1>
          <div className="flex items-center gap-2">
            <Badge
              variant={lead.status === "CONVERTED" ? "success" : "secondary"}
              data-testid="crm-lead-status"
            >
              {lead.status}
            </Badge>
            <span className="text-sm text-muted-foreground">{lead.source}</span>
          </div>
        </div>

        {canConvert && lead.status !== "CONVERTED" && (
          <Dialog>
            <DialogTrigger asChild>
              <Button data-testid="crm-lead-convert">
                {uiCopy("convert-to-deal")}
                <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{uiCopy("convert-to-deal")}</DialogTitle>
                <DialogDescription>{t("customerWorkspace.convertDescription")}</DialogDescription>
              </DialogHeader>
              <label className="grid gap-1 text-sm font-medium">
                {t("common.type")}
                <select
                  className="min-h-10 rounded-md border bg-background px-3"
                  value={role}
                  onChange={(event) => {
                    setPartyId("");
                    setRole(event.target.value === "CONTACT" ? "CONTACT" : "CUSTOMER");
                  }}
                >
                  <option value="CUSTOMER">{t("nav.customers")}</option>
                  <option value="CONTACT">{t("customerWorkspace.contacts")}</option>
                </select>
              </label>
              <PartyPicker
                role={role}
                value={partyId}
                onValueChange={setPartyId}
                placeholder={t("common.select")}
                searchPlaceholder={t("common.search")}
                emptyText={t("common.noResults")}
              />
              {convertMutation.isError && (
                <p role="alert" className="text-sm text-destructive">
                  {uiCopy("failed-to-convert-lead")}
                </p>
              )}
              <DialogFooter>
                {canCreateContact && (
                  <Button
                    variant="outline"
                    disabled={convertMutation.isPending || !!partyId}
                    onClick={() => convertMutation.mutate({ createNewContact: true })}
                  >
                    {t("customerWorkspace.newContact")}
                  </Button>
                )}
                <Button
                  disabled={convertMutation.isPending || !partyId}
                  onClick={() => convertMutation.mutate({ existingPartyId: partyId })}
                >
                  {convertMutation.isPending
                    ? uiCopy("converting")
                    : t("customerWorkspace.useSelected")}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </div>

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
          ) : (
            <Card>
              <CardHeader>
                <CardTitle>{uiCopy("automation")}</CardTitle>
                <CardDescription>{uiCopy("convert-this-lead-to")}</CardDescription>
              </CardHeader>
            </Card>
          )}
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
    </div>
  );
}
