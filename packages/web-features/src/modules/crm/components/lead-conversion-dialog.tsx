import { CrmSelect, CrmSelectItem } from "./crm-select";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { normalizeError } from "@corely/api-client";
import type { LeadDto } from "@corely/contracts";
import {
  Button,
  Input,
  Label,
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Checkbox,
} from "@corely/ui";
import { PartyPicker } from "@corely/web-shared/shared/components";
import { crmApi } from "@corely/web-shared/lib/crm-api";
import { customersApi } from "@corely/web-shared/lib/customers-api";
import { crmIdentitiesApi } from "@corely/web-shared/lib/crm-identities-api";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useCrmIdentityContext } from "../hooks/use-crm-identities";

export function LeadConversionDialog({ lead, disabled }: { lead: LeadDto; disabled?: boolean }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { key } = useCrmIdentityContext();
  const { data: access } = useEffectivePermissions();
  const canConvert =
    hasPermission(access?.permissions, "crm.deals.manage") &&
    hasPermission(access?.permissions, "party.customers.read");
  const canCreate = hasPermission(access?.permissions, "party.customers.manage");
  const [open, setOpen] = useState(false);
  const [partyId, setPartyId] = useState(lead.personId ?? "");
  const [role, setRole] = useState<"CUSTOMER" | "CONTACT">("CUSTOMER");
  const [companyId, setCompanyId] = useState(lead.companyId ?? "");
  const [companySearch, setCompanySearch] = useState(lead.companyName?.slice(0, 200) ?? "");
  const [createDeal, setCreateDeal] = useState(true);
  const [title, setTitle] = useState(
    lead.title ?? lead.companyName ?? [lead.firstName, lead.lastName].filter(Boolean).join(" ")
  );
  const person = useQuery({
    queryKey: key("detail", lead.personId),
    queryFn: () => crmIdentitiesApi.get(lead.personId ?? ""),
    enabled: open && canConvert && !!lead.personId,
    meta: { persist: false },
  });
  const company = useQuery({
    queryKey: key("detail", lead.companyId),
    queryFn: () => crmIdentitiesApi.get(lead.companyId ?? ""),
    enabled: open && canConvert && !!lead.companyId,
    meta: { persist: false },
  });
  const companies = useQuery({
    queryKey: key("conversion-companies", companySearch),
    queryFn: () => crmIdentitiesApi.list({ kind: "ORGANIZATION", q: companySearch, pageSize: 100 }),
    enabled: open && canConvert && !lead.companyId,
    meta: { persist: false },
  });
  const matches = useQuery({
    queryKey: key("conversion-matches", lead.id, lead.email),
    queryFn: async () => {
      const results = await Promise.all(
        (["CUSTOMER", "CONTACT"] as const).map(async (matchRole) => {
          const response = await customersApi.searchCustomers({
            role: matchRole,
            q: lead.email?.slice(0, 200) ?? "",
            pageSize: 100,
          });
          return response.customers
            .filter(
              (party) => party.email?.trim().toLowerCase() === lead.email?.trim().toLowerCase()
            )
            .map((party) => ({ ...party, role: matchRole }));
        })
      );
      return [...new Map(results.flat().map((party) => [party.id, party])).values()];
    },
    enabled: open && canConvert && !lead.personId && !!lead.email,
    meta: { persist: false },
  });
  const convert = useMutation({
    mutationFn: (createNewContact: boolean) =>
      crmApi.convertLead({
        leadId: lead.id,
        linkVersion: lead.linkVersion,
        createDeal,
        existingPartyId: createNewContact ? undefined : partyId || undefined,
        existingCompanyId: companyId || undefined,
        createNewContact,
        dealTitle: createDeal ? title.trim() || undefined : undefined,
      }),
    onSuccess: (result) => {
      void client.invalidateQueries();
      setOpen(false);
      toast.success(t("crm.conversion.converted"));
      navigate(
        result.deal
          ? `/crm/deals/${result.deal.id}`
          : `/crm/${result.contact.kind === "ORGANIZATION" ? "companies" : "contacts"}/${result.contact.id}`
      );
    },
  });
  if (!canConvert || lead.status === "CONVERTED") {
    return null;
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!convert.isPending) {
          setOpen(next);
          if (next) {
            convert.reset();
          }
        }
      }}
    >
      <DialogTrigger asChild>
        <Button disabled={disabled} data-testid="crm-lead-convert">
          {t("crm.conversion.title")}
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-xl max-h-[90dvh]">
        <DialogHeader>
          <DialogTitle>{t("crm.conversion.title")}</DialogTitle>
          <DialogDescription>{t("crm.conversion.help")}</DialogDescription>
        </DialogHeader>
        {lead.personId ? (
          <Link className="underline" to={`/crm/contacts/${lead.personId}`}>
            {person.data?.displayName ?? t("crm.inquiry.linkedPerson")}
          </Link>
        ) : (
          <>
            {matches.data && matches.data.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-medium">
                  {t("crm.conversion.matches", { email: lead.email })}
                </p>
                <div className="flex flex-wrap gap-2">
                  {matches.data.map((match) => (
                    <Button
                      key={match.id}
                      type="button"
                      size="sm"
                      variant={partyId === match.id ? "default" : "outline"}
                      onClick={() => {
                        setRole(match.role);
                        setPartyId(match.id);
                      }}
                    >
                      {match.displayName}
                    </Button>
                  ))}
                </div>
              </div>
            )}
            {matches.isError && (
              <p role="alert" className="text-sm">
                {t("crm.conversion.matchFailed")}
              </p>
            )}
            <div className="space-y-2">
              <Label htmlFor="conversion-role">{t("crm.conversion.existing")}</Label>
              <CrmSelect
                id="conversion-role"
                className="w-full"
                value={role}
                onValueChange={(selectedValue) => {
                  setPartyId("");
                  setRole(selectedValue === "CONTACT" ? "CONTACT" : "CUSTOMER");
                }}
              >
                <CrmSelectItem value="CUSTOMER">{t("nav.customers")}</CrmSelectItem>
                <CrmSelectItem value="CONTACT">{t("crm.directory.people")}</CrmSelectItem>
              </CrmSelect>
              <PartyPicker
                role={role}
                value={partyId}
                onValueChange={setPartyId}
                placeholder={t("common.select")}
                searchPlaceholder={t("common.search")}
                emptyText={t("common.noResults")}
              />
            </div>
          </>
        )}
        {lead.companyId ? (
          <Link className="underline" to={`/crm/companies/${lead.companyId}`}>
            {company.data?.displayName ?? t("crm.inquiry.linkedCompany")}
          </Link>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="conversion-company">{t("crm.conversion.company")}</Label>
            <Input
              maxLength={200}
              aria-label={t("crm.directory.searchCompanies")}
              value={companySearch}
              onChange={(event) => {
                setCompanySearch(event.target.value);
                setCompanyId("");
              }}
            />
            <CrmSelect
              id="conversion-company"
              className="w-full"
              value={companyId}
              onValueChange={(selectedValue) => setCompanyId(selectedValue)}
            >
              <CrmSelectItem value="">{t("crm.directory.noCompany")}</CrmSelectItem>
              {companies.data?.items.map((company) => (
                <CrmSelectItem key={company.id} value={company.id}>
                  {company.displayName}
                </CrmSelectItem>
              ))}
            </CrmSelect>
            {companies.isError && (
              <Button variant="outline" onClick={() => void companies.refetch()}>
                {t("common.retry")}
              </Button>
            )}
          </div>
        )}
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <Checkbox
            checked={createDeal}
            onCheckedChange={(selectedValue) => setCreateDeal(selectedValue === true)}
          />
          {t("crm.conversion.createDeal")}
        </label>
        {createDeal && (
          <div className="space-y-2">
            <Label htmlFor="conversion-title">{t("crm.conversion.dealTitle")}</Label>
            <Input
              id="conversion-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>
        )}
        {convert.isError && (
          <p role="alert" className="rounded border border-destructive/70 p-3 text-sm">
            {normalizeError(convert.error).detail}
          </p>
        )}
        <DialogFooter className="gap-2 sm:space-x-0">
          {canCreate &&
            !lead.personId &&
            (!companyId || lead.firstName?.trim() || lead.lastName?.trim()) && (
              <Button
                variant="outline"
                disabled={convert.isPending || !!partyId}
                onClick={() => convert.mutate(true)}
              >
                {t("crm.conversion.newContact")}
              </Button>
            )}
          <Button
            disabled={convert.isPending || (!partyId && !companyId)}
            onClick={() => convert.mutate(false)}
          >
            {convert.isPending
              ? t("common.saving")
              : !partyId && companyId
                ? t("crm.conversion.useCompany")
                : t("crm.conversion.useSelected")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ConvertedLeadLinks({ lead }: { lead: LeadDto }) {
  const { t } = useTranslation();
  const { key } = useCrmIdentityContext();
  const { data: access } = useEffectivePermissions();
  const permitted = hasPermission(access?.permissions, "party.customers.read");
  const identity = useQuery({
    queryKey: key("detail", lead.convertedPartyId),
    queryFn: () => crmIdentitiesApi.get(lead.convertedPartyId ?? ""),
    enabled: permitted && lead.status === "CONVERTED" && !!lead.convertedPartyId,
    meta: { persist: false },
  });
  if (
    lead.status !== "CONVERTED" ||
    (!lead.convertedDealId && !(permitted && (lead.convertedPartyId || lead.convertedCompanyId)))
  ) {
    return null;
  }
  return (
    <div className="rounded-lg border bg-card p-5 space-y-3">
      {permitted && lead.convertedPartyId && identity.isPending && (
        <p role="status">{t("common.loading")}</p>
      )}
      {permitted && lead.convertedPartyId && identity.isError && (
        <Button variant="outline" onClick={() => void identity.refetch()}>
          {t("common.retry")}
        </Button>
      )}
      {identity.data && (
        <Link
          className="block underline"
          to={`/crm/${identity.data.kind === "ORGANIZATION" ? "companies" : "contacts"}/${identity.data.id}`}
        >
          {identity.data.displayName}
        </Link>
      )}
      {permitted && lead.convertedCompanyId && (
        <Link className="block underline" to={`/crm/companies/${lead.convertedCompanyId}`}>
          {t("crm.conversion.openCompany")}
        </Link>
      )}
      {lead.convertedDealId && (
        <Link className="block underline" to={`/crm/deals/${lead.convertedDealId}`}>
          {t("crm.conversion.openDeal")}
        </Link>
      )}
    </div>
  );
}
