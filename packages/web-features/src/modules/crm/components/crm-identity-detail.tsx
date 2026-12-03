import { CrmSelect, CrmSelectItem } from "./crm-select";
import { useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { normalizeError } from "@corely/api-client";
import type { PartyKind } from "@corely/contracts";
import { CrmIdentityMerge } from "./crm-identity-merge";
import { CrmPartyTimeline } from "./crm-party-timeline";
import {
  Button,
  Input,
  Label,
  LoadingSkeleton,
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@corely/ui";
import { crmIdentitiesApi } from "@corely/web-shared/lib/crm-identities-api";
import { useCrmIdentityContext } from "../hooks/use-crm-identities";

export function CrmIdentityDetail({ kind }: { kind: PartyKind }) {
  const { id = "" } = useParams();
  const [archiveOpen, setArchiveOpen] = useState(false);
  const archiveTrigger = useRef<HTMLButtonElement>(null);
  const { t } = useTranslation();
  const { key, canManage, invalidate } = useCrmIdentityContext();
  const base = kind === "INDIVIDUAL" ? "/crm/contacts" : "/crm/companies";
  const query = useQuery({
    queryKey: key("detail", id),
    queryFn: () => crmIdentitiesApi.get(id),
    meta: { persist: false },
  });
  const archive = useMutation({
    mutationFn: () => crmIdentitiesApi.archive(id, !!query.data?.archivedAt),
    onSuccess: () => {
      setArchiveOpen(false);
      void invalidate();
    },
  });
  if (query.isPending) {
    return <LoadingSkeleton variant="detail" label={t("common.loading")} />;
  }
  if (query.isError) {
    return (
      <div role="alert" className="p-6 space-y-4">
        <p>{t("common.error")}</p>
        <Button onClick={() => void query.refetch()}>{t("common.retry")}</Button>
      </div>
    );
  }
  const identity = query.data;
  if (!identity || identity.kind !== kind) {
    return <p className="p-6">{t("crm.directory.notFound")}</p>;
  }
  const fields = [
    [t("crm.directory.email"), identity.email],
    [t("crm.directory.phone"), identity.phone],
    [t("crm.directory.jobTitle"), identity.jobTitle],
    [t("crm.directory.website"), identity.website],
  ].filter(([, value]) => value);
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-4xl mx-auto space-y-5">
      <AlertDialog
        open={archiveOpen}
        onOpenChange={(open) => {
          if (!archive.isPending) {
            setArchiveOpen(open);
          }
        }}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            archiveTrigger.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{t("crm.directory.archive")}</AlertDialogTitle>
            <AlertDialogDescription>{t("crm.directory.archiveConfirm")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={archive.isPending}>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={archive.isPending}
              onClick={(event) => {
                event.preventDefault();
                archive.mutate();
              }}
            >
              {t(archive.isPending ? "common.saving" : "crm.directory.archive")}
            </AlertDialogAction>
          </AlertDialogFooter>
          {archive.isError && <p role="alert">{normalizeError(archive.error).detail}</p>}
        </AlertDialogContent>
      </AlertDialog>
      <Link to={base} className="text-sm underline">
        {t(kind === "INDIVIDUAL" ? "crm.directory.people" : "crm.directory.companies")}
      </Link>
      <div className="flex flex-wrap justify-between gap-4 items-start">
        <h1 className="text-h1 break-words min-w-0">{identity.displayName}</h1>
        {canManage && !identity.mergedIntoPartyId && (
          <div className="flex flex-wrap gap-2">
            {!identity.archivedAt && (
              <Button asChild variant="outline">
                <Link to={`${base}/${id}/edit`}>{t("crm.directory.edit")}</Link>
              </Button>
            )}
            <Button
              variant="outline"
              disabled={archive.isPending}
              ref={archiveTrigger}
              onClick={() => {
                if (identity.archivedAt) {
                  archive.mutate();
                } else {
                  setArchiveOpen(true);
                }
              }}
            >
              {t(identity.archivedAt ? "crm.directory.restore" : "crm.directory.archive")}
            </Button>
          </div>
        )}
      </div>
      {identity.mergedIntoPartyId && (
        <p role="status" className="rounded-lg border p-4">
          {t("crm.merge.merged")}{" "}
          <Link className="underline" to={`${base}/${identity.mergedIntoPartyId}`}>
            {t("crm.merge.current")}
          </Link>
        </p>
      )}
      {!identity.archivedAt && <CrmIdentityMerge identity={identity} />}
      {identity.archivedAt && (
        <p className="text-sm text-muted-foreground">{t("common.archived")}</p>
      )}
      {fields.length > 0 && (
        <dl className="grid gap-4 sm:grid-cols-2 rounded-lg border bg-card p-5">
          {fields.map(([label, value]) => (
            <div key={label}>
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {archive.isError && <p role="alert">{normalizeError(archive.error).detail}</p>}
      <CrmPartyTimeline partyId={id} />
      {kind === "INDIVIDUAL" && (
        <CompanyEditor personId={id} disabled={!canManage || !!identity.archivedAt} />
      )}
    </div>
  );
}

function CompanyEditor({ personId, disabled }: { personId: string; disabled: boolean }) {
  const { t } = useTranslation();
  const { key, invalidate } = useCrmIdentityContext();
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<string | undefined>();
  const requests = useRef(new Map<string, string>());
  const current = useQuery({
    queryKey: key("company", personId),
    queryFn: () => crmIdentitiesApi.company(personId),
    meta: { persist: false },
  });
  const companies = useQuery({
    queryKey: key("company-options", q),
    queryFn: () => crmIdentitiesApi.list({ kind: "ORGANIZATION", q, pageSize: 100 }),
    meta: { persist: false },
    enabled: !disabled,
  });
  const save = useMutation({
    mutationFn: () => {
      const companyId = selected || null;
      const fingerprint = JSON.stringify([personId, companyId]);
      if (!requests.current.has(fingerprint)) {
        requests.current.set(fingerprint, crypto.randomUUID());
      }
      return crmIdentitiesApi.setCompany(personId, {
        companyId,
        idempotencyKey: requests.current.get(fingerprint)!,
      });
    },
    onSuccess: () => {
      requests.current.clear();
      setSelected(undefined);
      void invalidate();
    },
  });
  const value = selected ?? current.data?.companies[0]?.id ?? "";
  const options = new Map((current.data?.companies ?? []).map((company) => [company.id, company]));
  for (const company of companies.data?.items ?? []) {
    options.set(company.id, company);
  }
  return (
    <section className="rounded-lg border bg-card p-5 space-y-4">
      <h2 className="text-lg font-semibold">{t("crm.directory.company")}</h2>
      {current.isPending ? (
        <LoadingSkeleton variant="cards" label={t("common.loading")} />
      ) : current.isError ? (
        <div role="alert" className="space-y-2">
          <p>{t("common.error")}</p>
          <Button variant="outline" onClick={() => void current.refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : (
        <>
          {current.data?.companies.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("crm.directory.noCompany")}</p>
          )}
          <ul className="space-y-2">
            {current.data?.companies.map((company) => (
              <li key={company.id}>
                <Link to={`/crm/companies/${company.id}`} className="underline">
                  {company.displayName}
                </Link>
                {company.archivedAt && <span className="ml-2 text-sm">{t("common.archived")}</span>}
              </li>
            ))}
          </ul>
          {!disabled && (
            <div className="space-y-3">
              <Input
                aria-label={t("crm.directory.searchCompanies")}
                placeholder={t("crm.directory.searchCompanies")}
                value={q}
                onChange={(event) => setQ(event.target.value)}
              />
              <p className="text-sm text-muted-foreground">{t("crm.directory.companyHelp")}</p>
              <Label htmlFor="person-company">{t("crm.directory.company")}</Label>
              <CrmSelect
                id="person-company"
                className="w-full"
                value={value}
                onValueChange={(selectedValue) => setSelected(selectedValue)}
              >
                <CrmSelectItem value="">{t("crm.directory.noCompany")}</CrmSelectItem>
                {[...options.values()].map((company) => (
                  <CrmSelectItem
                    key={company.id}
                    value={company.id}
                    disabled={!!company.archivedAt}
                  >
                    {company.displayName}
                  </CrmSelectItem>
                ))}
              </CrmSelect>
              {companies.isError && (
                <div role="alert" className="space-y-2">
                  <p>{t("common.error")}</p>
                  <Button variant="outline" onClick={() => void companies.refetch()}>
                    {t("common.retry")}
                  </Button>
                </div>
              )}
              <Button
                disabled={selected === undefined || save.isPending}
                onClick={() => save.mutate()}
              >
                {save.isPending ? t("common.saving") : t("common.save")}
              </Button>
            </div>
          )}
        </>
      )}
      {save.isError && <p role="alert">{normalizeError(save.error).detail}</p>}
    </section>
  );
}
