import { CrmSelect, CrmSelectItem } from "./crm-select";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { normalizeError } from "@corely/api-client";
import type { LeadDto, PartyDto } from "@corely/contracts";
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

function defaultDealTitle(lead: LeadDto) {
  return (
    lead.title ?? lead.companyName ?? [lead.firstName, lead.lastName].filter(Boolean).join(" ")
  );
}

export function LeadConversionDialog({
  lead: initialLead,
  disabled,
  onClose,
  restoreFocus,
}: {
  lead: LeadDto;
  disabled?: boolean;
  onClose?: () => void;
  restoreFocus?: (converted: boolean) => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { key } = useCrmIdentityContext();
  const { data: access } = useEffectivePermissions();
  const canConvert =
    hasPermission(access?.permissions, "crm.deals.manage") &&
    hasPermission(access?.permissions, "party.customers.read");
  const canCreate = hasPermission(access?.permissions, "party.customers.manage");
  const [open, setOpen] = useState(!!onClose);
  const [refreshedLead, setRefreshedLead] = useState<LeadDto>();
  const [convertedContact, setConvertedContact] = useState<PartyDto>();
  const [linksChanged, setLinksChanged] = useState(false);
  const lead = refreshedLead ?? initialLead;
  const converted = lead.status === "CONVERTED";
  const resultTitle = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (open && converted) {
      resultTitle.current?.focus();
    }
  }, [open, converted]);
  const [partyId, setPartyId] = useState(lead.personId ?? "");
  const [role, setRole] = useState<"CUSTOMER" | "CONTACT">("CUSTOMER");
  const [companyId, setCompanyId] = useState(lead.companyId ?? "");
  const [companySearch, setCompanySearch] = useState(lead.companyName?.slice(0, 200) ?? "");
  const [createDeal, setCreateDeal] = useState(true);
  const [title, setTitle] = useState(defaultDealTitle(lead));
  const refresh = useMutation({
    mutationFn: () => crmApi.getLead(lead.id),
    onSuccess: (latest) => {
      if (latest.linkVersion === lead.linkVersion && latest.status !== "CONVERTED") {
        return;
      }
      setRefreshedLead(latest);
      setLinksChanged(latest.status !== "CONVERTED");
      setPartyId(latest.personId ?? "");
      setCompanyId(latest.companyId ?? "");
      setCompanySearch(latest.companyName?.slice(0, 200) ?? "");
      setTitle(defaultDealTitle(latest));
    },
    onSettled: async () => {
      await client.invalidateQueries();
    },
  });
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
      if (onClose) {
        setConvertedContact(result.contact);
        setRefreshedLead({
          ...lead,
          status: "CONVERTED",
          convertedPartyId: result.contact.id,
          convertedCompanyId: result.company?.id ?? null,
          convertedDealId: result.deal?.id ?? null,
        });
        void client.invalidateQueries();
        return;
      }
      void client.invalidateQueries();
      setOpen(false);
      toast.success(t("crm.conversion.converted"));
      navigate(
        result.deal
          ? `/crm/deals/${result.deal.id}`
          : `/crm/${result.contact.kind === "ORGANIZATION" ? "companies" : "contacts"}/${result.contact.id}`
      );
    },
    onError: async (error) => {
      if (onClose && [400, 409, 422].includes(normalizeError(error).status ?? 0)) {
        await refresh.mutateAsync().catch(() => undefined);
      }
    },
  });
  const busy = convert.isPending || refresh.isPending;
  const error = convert.isError && !linksChanged ? normalizeError(convert.error).detail : undefined;

  function submit(createNewContact: boolean) {
    setLinksChanged(false);
    convert.mutate(createNewContact);
  }

  function close() {
    if (busy) {
      return;
    }
    if (onClose) {
      onClose();
    } else {
      setOpen(false);
    }
  }

  if (!canConvert || (converted && !onClose)) {
    return null;
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          convert.reset();
          setOpen(true);
        } else {
          close();
        }
      }}
    >
      {!onClose && (
        <DialogTrigger asChild>
          <Button disabled={disabled} data-testid="crm-lead-convert">
            {t("crm.conversion.title")}
          </Button>
        </DialogTrigger>
      )}
      <DialogContent
        className="sm:max-w-xl max-h-[90dvh]"
        closeLabel={t("common.close")}
        onCloseAutoFocus={(event) => {
          if (!restoreFocus) {
            return;
          }
          event.preventDefault();
          restoreFocus(converted);
        }}
      >
        <DialogHeader className="pr-10">
          <DialogTitle ref={resultTitle} tabIndex={converted ? -1 : undefined}>
            {t(converted ? "crm.conversion.converted" : "crm.conversion.title")}
          </DialogTitle>
          <DialogDescription>
            {t(converted ? "crm.conversion.resultHelp" : "crm.conversion.help")}
          </DialogDescription>
        </DialogHeader>
        {converted ? (
          <>
            <ConvertedLeadLinks lead={lead} contact={convertedContact} />
            <DialogFooter>
              <Button onClick={close}>{t("crm.conversion.backToBoard")}</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            {linksChanged && (
              <p role="status" className="text-sm">
                {t("crm.conversion.linksChanged")}
              </p>
            )}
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
            {error && (
              <p role="alert" className="rounded border border-destructive/70 p-3 text-sm">
                {error}
              </p>
            )}
            {refresh.isError && (
              <Button variant="outline" disabled={busy} onClick={() => refresh.mutate()}>
                {t("crm.conversion.refreshLead")}
              </Button>
            )}
            <DialogFooter className="gap-2 sm:space-x-0">
              {onClose && (
                <Button variant="ghost" disabled={busy} onClick={close}>
                  {t("common.cancel")}
                </Button>
              )}
              {canCreate &&
                !lead.personId &&
                (!companyId || lead.firstName?.trim() || lead.lastName?.trim()) && (
                  <Button
                    variant="outline"
                    disabled={busy || refresh.isError || !!partyId}
                    onClick={() => submit(true)}
                  >
                    {t("crm.conversion.newContact")}
                  </Button>
                )}
              <Button
                disabled={busy || refresh.isError || (!partyId && !companyId)}
                onClick={() => submit(false)}
              >
                {convert.isPending
                  ? t("common.saving")
                  : !partyId && companyId
                    ? t("crm.conversion.useCompany")
                    : t("crm.conversion.useSelected")}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function ConvertedLeadLinks({ lead, contact }: { lead: LeadDto; contact?: PartyDto }) {
  const { t } = useTranslation();
  const { key } = useCrmIdentityContext();
  const { data: access } = useEffectivePermissions();
  const permitted = hasPermission(access?.permissions, "party.customers.read");
  const identity = useQuery({
    queryKey: key("detail", lead.convertedPartyId),
    queryFn: () => crmIdentitiesApi.get(lead.convertedPartyId ?? ""),
    enabled: permitted && lead.status === "CONVERTED" && !!lead.convertedPartyId && !contact,
    meta: { persist: false },
  });
  if (
    lead.status !== "CONVERTED" ||
    (!lead.convertedDealId && !(permitted && (lead.convertedPartyId || lead.convertedCompanyId)))
  ) {
    return null;
  }
  const linkedContact = contact ?? identity.data;
  return (
    <div className="rounded-lg border bg-card p-5 space-y-3">
      {permitted && !contact && lead.convertedPartyId && identity.isPending && (
        <p role="status">{t("common.loading")}</p>
      )}
      {permitted && !contact && lead.convertedPartyId && identity.isError && (
        <Button variant="outline" onClick={() => void identity.refetch()}>
          {t("common.retry")}
        </Button>
      )}
      {permitted && linkedContact && (
        <Link
          className="block underline"
          to={`/crm/${linkedContact.kind === "ORGANIZATION" ? "companies" : "contacts"}/${linkedContact.id}`}
        >
          {linkedContact.displayName}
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
