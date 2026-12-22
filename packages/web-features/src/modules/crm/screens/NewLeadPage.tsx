import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { LeadFields, useLeadAccess, useSubmissionKey } from "../components/lead-links";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { crmIdentitiesApi } from "@corely/web-shared/lib/crm-identities-api";
import { useCrmIdentityContext } from "../hooks/use-crm-identities";
import { LoadingSkeleton } from "@corely/ui";
import type { PartyDto, CreateLeadInput } from "@corely/contracts";
import React, { useState } from "react";
import { createPath, Link, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import {
  Button,
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  CardDescription,
  Input,
  Label,
  Textarea,
} from "@corely/ui";
import { toast } from "sonner"; // Use sonner consistently

export default function NewLeadPage() {
  const [params] = useSearchParams();
  const id = params.get("partyId");
  const { key } = useCrmIdentityContext();
  const { read, loading } = useLeadAccess();
  const { t } = useTranslation();
  const initial = useQuery({
    queryKey: key("detail", id),
    queryFn: () => crmIdentitiesApi.get(id ?? ""),
    enabled: !!id && read,
    meta: { persist: false },
  });
  if (id && !loading && !read) {
    return <p role="alert">{t("customerWorkspace.readRequired")}</p>;
  }
  if (id && initial.isPending) {
    return <LoadingSkeleton variant="detail" label={t("common.loading")} />;
  }
  if (id && (initial.isError || initial.data?.archivedAt)) {
    return <p role="alert">{t("crm.directory.notFound")}</p>;
  }
  return <LeadForm key={id} initial={initial.data} />;
}
function LeadForm({ initial }: { initial?: PartyDto }) {
  const requestKey = useSubmissionKey();
  const [busy, setBusy] = useState(false);
  const person = initial?.kind === "INDIVIDUAL" ? initial : undefined;
  const company = initial?.kind === "ORGANIZATION" ? initial : undefined;
  const uiCopy = useUiCopy("ui.crm-newleadpage");
  const returnParams = new URLSearchParams(useLocation().search);
  returnParams.delete("partyId");
  const leadsPath = createPath({ pathname: "/crm/leads", search: returnParams.toString() });
  const navigate = useNavigate();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [formData, setFormData] = useState({
    title: "",
    personId: person?.id ?? "",
    companyId: company?.id ?? "",
    firstName: person?.firstName || person?.displayName || "",
    lastName: person?.lastName ?? "",
    companyName: company?.displayName ?? "",
    email: person?.email ?? "",
    phone: person?.phone ?? "",
    source: "MANUAL",
    notes: "",
  });

  const createMutation = useMutation({
    mutationFn: (data: CreateLeadInput) =>
      crmApi.createLead({ ...data, idempotencyKey: requestKey(data) }),
    onSuccess: () => {
      toast.success(uiCopy("lead-created-successfully"));
      void queryClient.invalidateQueries();
      navigate(leadsPath);
    },
    onError: (error) => {
      toast.error(uiCopy("failed-to-create-lead"));
      console.error(error);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || createMutation.isPending) {
      return;
    }
    createMutation.mutate({
      ...formData,
      status: "NEW",
      source: "MANUAL",
      email: formData.email.trim() || undefined,
      title: formData.title.trim() || null,
      personId: formData.personId || null,
      companyId: formData.companyId || null,
    });
  };

  const edited = React.useRef(new Set<string>());
  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    edited.current.add(e.target.name);
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  return (
    <PageLayout>
      <PageHeader
        title={uiCopy("new-lead")}
        titleTestId="crm-lead-form-header"
        back={{ to: leadsPath, label: t("common.back") }}
        actions={
          <>
            <Button asChild variant="outline">
              <Link to={leadsPath}>{t("common.cancel")}</Link>
            </Button>
            <Button
              type="submit"
              form="crm-lead-form"
              variant="accent"
              disabled={busy || createMutation.isPending}
              data-testid="crm-lead-save"
            >
              {createMutation.isPending ? uiCopy("creating") : uiCopy("create-lead")}
            </Button>
          </>
        }
      />

      <Card>
        <CardHeader>
          <CardTitle>{uiCopy("lead-details")}</CardTitle>
          <CardDescription>{uiCopy("enter-the-information-for")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            id="crm-lead-form"
            onSubmit={handleSubmit}
            className="space-y-4"
            data-testid="crm-lead-form"
          >
            <fieldset disabled={createMutation.isPending} className="space-y-4 min-w-0">
              <LeadFields
                snapshot={formData}
                fields={formData}
                onBusy={setBusy}
                onChange={(patch) => setFormData((old) => ({ ...old, ...patch }))}
                prefill={(p) =>
                  setFormData((old) => ({
                    ...old,
                    ...(p.kind === "INDIVIDUAL"
                      ? {
                          firstName: edited.current.has("firstName")
                            ? old.firstName
                            : p.firstName || p.displayName,
                          lastName: edited.current.has("lastName")
                            ? old.lastName
                            : (p.lastName ?? ""),
                          email: edited.current.has("email") ? old.email : (p.email ?? ""),
                          phone: edited.current.has("phone") ? old.phone : (p.phone ?? ""),
                        }
                      : {
                          companyName: edited.current.has("companyName")
                            ? old.companyName
                            : p.displayName,
                        }),
                  }))
                }
              />
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="firstName">{uiCopy("first-name")}</Label>
                  <Input
                    id="firstName"
                    name="firstName"
                    value={formData.firstName}
                    onChange={handleChange}
                    required={!formData.personId && !formData.companyId && !formData.title.trim()}
                    data-testid="crm-lead-first-name"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="lastName">{uiCopy("last-name")}</Label>
                  <Input
                    id="lastName"
                    name="lastName"
                    value={formData.lastName}
                    onChange={handleChange}
                    data-testid="crm-lead-last-name"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="companyName">{uiCopy("company-name-optional")}</Label>
                <Input
                  id="companyName"
                  name="companyName"
                  value={formData.companyName}
                  onChange={handleChange}
                  data-testid="crm-lead-company-name"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="email">{uiCopy("email")}</Label>
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    value={formData.email}
                    onChange={handleChange}
                    data-testid="crm-lead-email"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="phone">{uiCopy("phone")}</Label>
                  <Input
                    id="phone"
                    name="phone"
                    value={formData.phone}
                    onChange={handleChange}
                    data-testid="crm-lead-phone"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="notes">{uiCopy("notes")}</Label>
                <Textarea
                  id="notes"
                  name="notes"
                  value={formData.notes}
                  onChange={handleChange}
                  rows={4}
                  data-testid="crm-lead-notes"
                />
              </div>
            </fieldset>
          </form>
        </CardContent>
      </Card>
    </PageLayout>
  );
}
