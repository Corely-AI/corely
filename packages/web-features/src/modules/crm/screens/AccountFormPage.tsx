import { CrmSelect, CrmSelectItem } from "../components/crm-select";
import React, { useState, useEffect, useRef } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Save } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Card, CardContent, CardHeader, CardTitle } from "@corely/ui";
import { Button } from "@corely/ui";
import { Input, Textarea } from "@corely/ui";
import { Label } from "@corely/ui";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import type { CreateAccountInput, CrmAccountType, AccountStatus } from "@corely/contracts";
import {
  CustomAttributesSection,
  type CustomAttributesValue,
} from "@corely/web-shared/shared/custom-attributes";

type FormData = {
  name: string;
  email: string;
  phone: string;
  website: string;
  industry: string;
  accountType: string;
  status: string;
  ownerUserId: string;
  notes: string;
};

const EMPTY_FORM: FormData = {
  name: "",
  email: "",
  phone: "",
  website: "",
  industry: "",
  accountType: "CUSTOMER",
  status: "ACTIVE",
  ownerUserId: "",
  notes: "",
};

export default function AccountFormPage() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const isEdit = !!id;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<FormData>(EMPTY_FORM);
  const [customAttributes, setCustomAttributes] = useState<CustomAttributesValue>({
    dimensionAssignments: [],
    customFieldValues: {},
  });
  const customAttributesRef = useRef<CustomAttributesValue>({
    dimensionAssignments: [],
    customFieldValues: {},
  });

  const handleCustomAttributesChange = (next: CustomAttributesValue) => {
    customAttributesRef.current = next;
    setCustomAttributes(next);
  };

  // Load existing account if editing
  const { data: existing } = useQuery({
    queryKey: ["account", id],
    queryFn: () => crmApi.getAccount(id!),
    enabled: isEdit,
  });
  const { data: existingCustomAttributes } = useQuery({
    queryKey: ["account", id, "custom-attributes"],
    queryFn: () => crmApi.getAccountCustomAttributes(id!),
    enabled: isEdit && !!id,
  });

  useEffect(() => {
    if (existing) {
      setForm({
        name: existing.name,
        email: existing.email ?? "",
        phone: existing.phone ?? "",
        website: existing.website ?? "",
        industry: existing.industry ?? "",
        accountType: existing.accountType,
        status: existing.status,
        ownerUserId: existing.ownerUserId ?? "",
        notes: existing.notes ?? "",
      });
    }
  }, [existing]);

  useEffect(() => {
    if (existingCustomAttributes) {
      const next = {
        customFieldValues: existingCustomAttributes.customFieldValues,
        dimensionAssignments: existingCustomAttributes.dimensionAssignments,
      };
      customAttributesRef.current = next;
      setCustomAttributes(next);
    }
  }, [existingCustomAttributes]);

  const createMutation = useMutation({
    mutationFn: async (input: CreateAccountInput) => {
      const account = await crmApi.createAccount(input);
      const attributes = customAttributesRef.current;
      if (
        Object.keys(attributes.customFieldValues).length > 0 ||
        attributes.dimensionAssignments.length > 0
      ) {
        await crmApi.setAccountCustomAttributes(account.id, {
          customFieldValues: attributes.customFieldValues,
          dimensionAssignments: attributes.dimensionAssignments,
        });
      }
      return account;
    },
    onSuccess: (account) => {
      void queryClient.invalidateQueries({ queryKey: ["accounts"] });
      void queryClient.invalidateQueries({ queryKey: ["account", account.id] });
      navigate(`/crm/accounts/${account.id}`);
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (patch: Record<string, unknown>) => {
      const account = await crmApi.updateAccount(id!, patch);
      const attributes = customAttributesRef.current;
      if (
        Object.keys(attributes.customFieldValues).length > 0 ||
        attributes.dimensionAssignments.length > 0
      ) {
        await crmApi.setAccountCustomAttributes(account.id, {
          customFieldValues: attributes.customFieldValues,
          dimensionAssignments: attributes.dimensionAssignments,
        });
      }
      return account;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["accounts"] });
      void queryClient.invalidateQueries({ queryKey: ["account", id] });
      navigate(`/crm/accounts/${id}`);
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      name: form.name,
      email: form.email || undefined,
      phone: form.phone || undefined,
      website: form.website || undefined,
      industry: form.industry || undefined,
      accountType: form.accountType as CrmAccountType,
      status: form.status as AccountStatus,
      ownerUserId: form.ownerUserId || undefined,
      notes: form.notes || undefined,
    };

    if (isEdit) {
      updateMutation.mutate(payload);
    } else {
      createMutation.mutate(payload as CreateAccountInput);
    }
  };

  const setField = (key: keyof FormData, value: string) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const isPending = createMutation.isPending || updateMutation.isPending;

  return (
    <div className="p-6 lg:p-8 space-y-6 animate-fade-in">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" onClick={() => navigate(-1)}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <h1 className="text-h1 text-foreground">
          {isEdit ? t("crm.accountForm.editTitle") : t("crm.accountForm.newTitle")}
        </h1>
      </div>

      <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Identity Section (writes to Party) */}
        <Card>
          <CardHeader>
            <CardTitle>{t("crm.accountForm.identityTitle")}</CardTitle>
            <p className="text-xs text-muted-foreground">
              {t("crm.accountForm.identityDescription")}
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label htmlFor="name">{t("crm.accountForm.accountNameRequired")}</Label>
              <Input
                id="name"
                value={form.name}
                onChange={(e) => setField("name", e.target.value)}
                required
                data-testid="crm-account-name"
              />
            </div>
            <div>
              <Label htmlFor="email">{t("common.email")}</Label>
              <Input
                id="email"
                type="email"
                value={form.email}
                onChange={(e) => setField("email", e.target.value)}
                data-testid="crm-account-email"
              />
            </div>
            <div>
              <Label htmlFor="phone">{t("common.phone")}</Label>
              <Input
                id="phone"
                value={form.phone}
                onChange={(e) => setField("phone", e.target.value)}
                data-testid="crm-account-phone"
              />
            </div>
            <div>
              <Label htmlFor="website">{t("common.website")}</Label>
              <Input
                id="website"
                value={form.website}
                onChange={(e) => setField("website", e.target.value)}
                placeholder={t("crm.accountForm.websitePlaceholder")}
              />
            </div>
            <div>
              <Label htmlFor="industry">{t("crm.accountForm.industry")}</Label>
              <Input
                id="industry"
                value={form.industry}
                onChange={(e) => setField("industry", e.target.value)}
              />
            </div>
          </CardContent>
        </Card>

        {/* CRM Profile Section */}
        <Card>
          <CardHeader>
            <CardTitle>{t("crm.accountForm.profileTitle")}</CardTitle>
            <p className="text-xs text-muted-foreground">
              {t("crm.accountForm.profileDescription")}
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div>
              <Label htmlFor="accountType">{t("crm.accountForm.accountType")}</Label>
              <CrmSelect
                id="accountType"
                value={form.accountType}
                onValueChange={(selectedValue) => setField("accountType", selectedValue)}
                className="w-full"
                data-testid="crm-account-type"
              >
                <CrmSelectItem value="CUSTOMER">{t("crm.accounts.type.customer")}</CrmSelectItem>
                <CrmSelectItem value="VENDOR">{t("crm.accounts.type.vendor")}</CrmSelectItem>
                <CrmSelectItem value="PARTNER">{t("crm.accounts.type.partner")}</CrmSelectItem>
                <CrmSelectItem value="OTHER">{t("crm.accounts.type.other")}</CrmSelectItem>
              </CrmSelect>
            </div>
            <div>
              <Label htmlFor="status">{t("common.status")}</Label>
              <CrmSelect
                id="status"
                value={form.status}
                onValueChange={(selectedValue) => setField("status", selectedValue)}
                className="w-full"
                data-testid="crm-account-status"
              >
                <CrmSelectItem value="ACTIVE">{t("crm.accounts.status.active")}</CrmSelectItem>
                <CrmSelectItem value="INACTIVE">{t("crm.accounts.status.inactive")}</CrmSelectItem>
                <CrmSelectItem value="PROSPECT">{t("crm.accounts.status.prospect")}</CrmSelectItem>
              </CrmSelect>
            </div>
            <div>
              <Label htmlFor="notes">{t("common.notes")}</Label>
              <Textarea
                id="notes"
                value={form.notes}
                onChange={(e) => setField("notes", e.target.value)}
                rows={4}
                className="w-full"
              />
            </div>
          </CardContent>
        </Card>

        <div className="md:col-span-2 flex justify-end gap-3">
          <Button type="button" variant="outline" onClick={() => navigate(-1)}>
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            variant="accent"
            disabled={isPending}
            data-testid="crm-account-save"
          >
            <Save className="h-4 w-4" />
            {isPending
              ? t("common.saving")
              : isEdit
                ? t("crm.accountForm.update")
                : t("crm.accountForm.create")}
          </Button>
        </div>
      </form>

      <div data-testid="crm-account-custom-attributes">
        <CustomAttributesSection
          entityType="party"
          mode="edit"
          value={customAttributes}
          onChange={handleCustomAttributesChange}
        />
      </div>
    </div>
  );
}
