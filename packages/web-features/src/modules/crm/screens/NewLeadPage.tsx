import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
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
  const uiCopy = useUiCopy("ui.crm-newleadpage");
  const navigate = useNavigate();
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [formData, setFormData] = useState({
    firstName: "",
    lastName: "",
    companyName: "",
    email: "",
    phone: "",
    source: "MANUAL",
    notes: "",
  });

  const createMutation = useMutation({
    mutationFn: (data: any) => crmApi.createLead(data),
    onSuccess: () => {
      toast.success(uiCopy("lead-created-successfully"));
      void queryClient.invalidateQueries({ queryKey: ["leads"] });
      navigate("/crm/leads");
    },
    onError: (error) => {
      toast.error(uiCopy("failed-to-create-lead"));
      console.error(error);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    createMutation.mutate(formData);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  return (
    <PageLayout>
      <PageHeader
        title={uiCopy("new-lead")}
        titleTestId="crm-lead-form-header"
        back={{ to: "/crm/leads", label: t("common.back") }}
        actions={
          <>
            <Button asChild variant="outline">
              <Link to="/crm/leads">{t("common.cancel")}</Link>
            </Button>
            <Button
              type="submit"
              form="crm-lead-form"
              variant="accent"
              disabled={createMutation.isPending}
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
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="firstName">{uiCopy("first-name")}</Label>
                <Input
                  id="firstName"
                  name="firstName"
                  value={formData.firstName}
                  onChange={handleChange}
                  required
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
                  required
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
          </form>
        </CardContent>
      </Card>
    </PageLayout>
  );
}
